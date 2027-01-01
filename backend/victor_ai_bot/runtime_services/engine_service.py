from __future__ import annotations

import math
import time
from types import SimpleNamespace
from typing import Any, Dict, List, Mapping

from victor_ai_bot.aqe.arbitrage.cross_cex_dex_engine import CrossCEXDEXArbitrageEngine
from victor_ai_bot.aqe.cross_chain import CrossChainArbitrageEngine
from victor_ai_bot.aqe.funding import FundingArbStrategy, FundingArbConfig
from victor_ai_bot.aqe.mev.flash_arb_adapter import opportunity_from_engine_candidate
from victor_ai_bot.aqe.mev.search_engine import MEVSearchEngine
from victor_ai_bot.aqe.mev.simulator import (
    AnvilForkExecutor,
    validate_deterministic_simulation_evidence,
)
from victor_ai_bot.aqe.meta.predictor import predict_candidate_success
from victor_ai_bot.engine_control import (
    EngineAdmissionGovernor,
    apply_engine_budgets,
    apply_interference_controls,
    default_engine_capability_registry,
)
from victor_ai_bot.engine_control.models import EngineOpportunity
from victor_ai_bot.telemetry.engine_metrics import EngineMetrics
from victor_ai_bot.treasury.engine_capital_policy import engine_capital_limits


class EngineService:
    def __init__(
        self,
        *,
        capture_engine: Any | None = None,
        telemetry_service: Any | None = None,
        mev_fork_executor: Any | None = None,
        config: Any | None = None,
    ):
        self.capture_engine = capture_engine
        self.telemetry_service = telemetry_service
        self.registry = default_engine_capability_registry()
        self.governor = EngineAdmissionGovernor(self.registry)
        self.metrics = EngineMetrics()
        self.cross_cex_dex = CrossCEXDEXArbitrageEngine()
        self.funding = FundingArbStrategy(
            cfg=FundingArbConfig(enabled=True, min_rate_diff=0.00005, max_positions=6)
        )
        self.cross_chain = CrossChainArbitrageEngine()
        chain_cfg = getattr(config, "chain", None)
        execution_cfg = getattr(config, "execution", None)
        self.mev = MEVSearchEngine(
            fork_executor=mev_fork_executor if mev_fork_executor is not None else AnvilForkExecutor(),
            router=str(getattr(chain_cfg, "univ3_swap_router", "") or ""),
            provider=str(getattr(execution_cfg, "flash_provider", "") or ""),
            profit_to=str(getattr(execution_cfg, "profit_to", "") or ""),
        )
        self._last: Dict[str, Any] = {"items": []}

    def _telemetry_points(self, engine_type: str) -> int:
        if self.telemetry_service is None:
            return 0
        rows = self.telemetry_service.store.filter(event_type="engine_outcome", limit=2000)
        return sum(
            1
            for row in rows
            if str((row.get("payload") or {}).get("engine_type") or "") == str(engine_type)
        )

    def _calibration_points(self, engine_type: str) -> int:
        if self.telemetry_service is None:
            return 0
        rows = self.telemetry_service.store.filter(event_type="engine_decision", limit=2000)
        return sum(
            1
            for row in rows
            if str((row.get("payload") or {}).get("engine_type") or "") == str(engine_type)
        )

    @staticmethod
    def _is_evm_address(value: Any) -> bool:
        text = str(value or "")
        if len(text) != 42 or not text.startswith("0x"):
            return False
        try:
            int(text[2:], 16)
        except ValueError:
            return False
        return True

    @staticmethod
    def _verified_simulation_economics(
        evidence: Mapping[str, Any],
        *,
        gross_profit_micro: int,
        expected_net_profit_micro: int,
        gas_cost_micro: int,
        borrow_cost_micro: int,
    ) -> tuple[Mapping[str, Any] | None, str]:
        simulation = evidence.get("simulation_evidence")
        if not isinstance(simulation, Mapping):
            return None, "capture_simulation_unverified"
        gate = validate_deterministic_simulation_evidence(simulation)
        if gate.get("ok") is not True:
            return None, str(gate.get("reason_code") or "capture_simulation_unverified")
        if str(gate.get("simulation_id") or "") != str(evidence.get("simulation_id") or ""):
            return None, "capture_simulation_identity_mismatch"
        try:
            simulated_net = int(round(float(gate.get("expected_realized_profit_usd")) * 1_000_000))
            economics = simulation.get("economics")
            if not isinstance(economics, Mapping):
                return None, "capture_simulation_cost_economics_missing"
            simulated_gross = int(round(float(economics.get("gross_asset_delta_usd")) * 1_000_000))
            simulated_gas = int(round(float(economics.get("gas_cost_usd")) * 1_000_000))
            simulated_borrow = int(round(float(economics.get("borrow_cost_usd")) * 1_000_000))
        except (TypeError, ValueError, OverflowError):
            return None, "capture_cost_economics_invalid"
        if abs(simulated_net - expected_net_profit_micro) > 1:
            return None, "capture_profit_not_reconciled_to_simulation"
        if abs(simulated_gross - gross_profit_micro) > 1:
            return None, "capture_gross_profit_not_reconciled_to_simulation"
        if abs(simulated_gas - gas_cost_micro) > 1:
            return None, "capture_gas_not_reconciled_to_simulation"
        if abs(simulated_borrow - borrow_cost_micro) > 1:
            return None, "capture_borrow_cost_not_reconciled_to_simulation"
        if int(evidence.get("other_costs_usd_micro") or 0) != 0:
            return None, "capture_other_costs_not_supported_by_simulation_contract"
        return simulation, "capture_simulation_verified"

    @classmethod
    def _verified_route_legs(cls, raw_legs: Any) -> tuple[list[Any] | None, str]:
        if not isinstance(raw_legs, list) or not raw_legs:
            return None, "capture_route_legs_missing"
        legs = []
        for raw_leg in raw_legs:
            if not isinstance(raw_leg, Mapping):
                return None, "capture_route_leg_invalid"
            venue = str(raw_leg.get("venue") or "").strip()
            token_in = str(raw_leg.get("token_in") or "").strip()
            token_out = str(raw_leg.get("token_out") or "").strip()
            dex = str(raw_leg.get("dex") or "").strip()
            try:
                amount_in = int(raw_leg.get("amount_in"))
                min_out = int(raw_leg.get("min_out"))
            except (TypeError, ValueError, OverflowError):
                return None, "capture_route_amount_invalid"
            if (
                not venue or not dex or not cls._is_evm_address(token_in)
                or not cls._is_evm_address(token_out) or amount_in <= 0 or min_out <= 0
            ):
                return None, "capture_route_leg_unverified"
            legs.append(SimpleNamespace(
                venue=venue, dex=dex, token_in=token_in, token_out=token_out,
                amount_in=str(amount_in), min_out=str(min_out),
                data=str(raw_leg.get("data") or "0x"),
            ))
        return legs, "capture_route_verified"

    @staticmethod
    def _verified_size_curve(raw_curve: Any) -> tuple[list[dict[str, float]] | None, str]:
        if not isinstance(raw_curve, list) or not raw_curve:
            return None, "capture_quote_size_curve_missing"
        curve = []
        for point in raw_curve:
            if not isinstance(point, Mapping):
                return None, "capture_quote_size_curve_invalid"
            try:
                size_mult = float(point.get("size_mult"))
                after_cost_profit = float(point.get("after_cost_profit_usd"))
            except (TypeError, ValueError, OverflowError):
                return None, "capture_quote_size_curve_invalid"
            if (
                not math.isfinite(size_mult) or not math.isfinite(after_cost_profit)
                or size_mult <= 0.0 or after_cost_profit <= 0.0
            ):
                return None, "capture_quote_size_curve_invalid"
            curve.append({"size_mult": size_mult, "after_cost_profit_usd": after_cost_profit})
        return curve, "capture_quote_size_curve_verified"

    def _evidence_backed_capture_opp(
        self, opportunity: EngineOpportunity, *, chain_id: int
    ) -> tuple[Any | None, str]:
        """Build a capture input only from an explicit, fresh quote/simulation contract."""
        metadata = dict(opportunity.metadata or {})
        evidence = metadata.get("execution_capture_evidence")
        if not isinstance(evidence, Mapping):
            return None, "capture_evidence_missing"

        required = (
            "evidence_id",
            "source",
            "status",
            "quote_id",
            "quoted_at_ms",
            "expires_at_ms",
            "max_age_ms",
            "chain_id",
            "route_id",
            "capital_required_usd",
            "executable_depth_usd",
            "gross_profit_usd_micro",
            "expected_net_profit_usd_micro",
            "gas_cost_usd_micro",
            "borrow_cost_usd_micro",
            "other_costs_usd_micro",
            "p_success",
            "freshness_score",
            "liquidity_fragility",
            "slippage_sensitivity",
            "venue_reliability_score",
            "private_send_preference",
            "exec_ready",
            "route_legs",
            "quote_economic_size_curve",
            "simulation_id",
            "simulation_evidence",
        )
        if any(evidence.get(key) in (None, "") for key in required):
            return None, "capture_evidence_incomplete"
        if str(evidence.get("status") or "").lower() != "verified":
            return None, "capture_evidence_unverified"
        if evidence.get("exec_ready") is not True:
            return None, "capture_evidence_not_execution_ready"

        try:
            quoted_at_ms = int(evidence["quoted_at_ms"])
            expires_at_ms = int(evidence["expires_at_ms"])
            evidence_chain_id = int(evidence["chain_id"])
            capital_required_usd = float(evidence["capital_required_usd"])
            executable_depth_usd = float(evidence["executable_depth_usd"])
            max_age_ms = int(evidence["max_age_ms"])
            gross_profit_micro = int(evidence["gross_profit_usd_micro"])
            expected_net_profit_micro = int(evidence["expected_net_profit_usd_micro"])
            gas_cost_micro = int(evidence["gas_cost_usd_micro"])
            borrow_cost_micro = int(evidence["borrow_cost_usd_micro"])
            other_costs_micro = int(evidence["other_costs_usd_micro"])
            p_success = float(evidence["p_success"])
            freshness_score = float(evidence["freshness_score"])
            liquidity_fragility = float(evidence["liquidity_fragility"])
            slippage_sensitivity = float(evidence["slippage_sensitivity"])
            venue_reliability = float(evidence["venue_reliability_score"])
        except (TypeError, ValueError, OverflowError):
            return None, "capture_evidence_numeric_invalid"

        now_ms = int(time.time() * 1000)
        if (
            quoted_at_ms <= 0
            or quoted_at_ms > now_ms
            or expires_at_ms <= now_ms
            or max_age_ms <= 0
            or now_ms - quoted_at_ms > max_age_ms
        ):
            return None, "capture_quote_stale_or_invalid"
        if evidence_chain_id != int(chain_id):
            return None, "capture_chain_mismatch"
        if not str(evidence.get("quote_id") or "").strip():
            return None, "capture_quote_identity_missing"
        if not str(evidence.get("route_id") or "").strip():
            return None, "capture_route_identity_missing"
        if capital_required_usd <= 0.0 or executable_depth_usd <= 0.0:
            return None, "capture_depth_or_capital_invalid"
        if capital_required_usd > executable_depth_usd:
            return None, "capture_notional_exceeds_verified_depth"
        if (
            gross_profit_micro <= 0
            or expected_net_profit_micro <= 0
            or gas_cost_micro < 0
            or borrow_cost_micro < 0
            or other_costs_micro < 0
            or abs(gross_profit_micro - gas_cost_micro - borrow_cost_micro - other_costs_micro - expected_net_profit_micro) > 1
        ):
            return None, "capture_unit_economics_invalid"
        bounded = (p_success, freshness_score, liquidity_fragility, slippage_sensitivity, venue_reliability)
        if any(not math.isfinite(value) or value < 0.0 or value > 1.0 for value in bounded):
            return None, "capture_quality_evidence_invalid"

        simulation, simulation_reason = self._verified_simulation_economics(
            evidence,
            gross_profit_micro=gross_profit_micro,
            expected_net_profit_micro=expected_net_profit_micro,
            gas_cost_micro=gas_cost_micro,
            borrow_cost_micro=borrow_cost_micro,
        )
        if simulation is None:
            return None, simulation_reason

        legs, legs_reason = self._verified_route_legs(evidence.get("route_legs"))
        if legs is None:
            return None, legs_reason

        quote_curve, curve_reason = self._verified_size_curve(
            evidence.get("quote_economic_size_curve")
        )
        if quote_curve is None:
            return None, curve_reason

        route_id = str(evidence["route_id"])
        declared_route_id = str(metadata.get("route_id") or "").strip()
        if declared_route_id and route_id != declared_route_id:
            return None, "capture_route_identity_mismatch"
        if not isinstance(evidence.get("private_send_preference"), bool):
            return None, "capture_private_send_policy_invalid"
        capture_metadata = {
            "route_family": str(opportunity.route_family),
            "strategy_family": str(opportunity.strategy_family),
            "capital_required_usd": capital_required_usd,
            "executable_depth_usd": executable_depth_usd,
            "p_success": p_success,
            "freshness_score": freshness_score,
            "liquidity_fragility": liquidity_fragility,
            "slippage_sensitivity": slippage_sensitivity,
            "venue_reliability_score": venue_reliability,
            "private_send_preference": bool(evidence["private_send_preference"]),
            "safety": {"exec_ready": True},
            "unit_econ": {
                "expected_profit_usd_micro": str(gross_profit_micro),
                "gas_cost_usd_micro": str(gas_cost_micro),
                "borrow_cost_usd_micro": str(borrow_cost_micro),
            },
            "quote_economic_size_curve": quote_curve,
            "age_ms": max(0, now_ms - quoted_at_ms),
            "expected_net_profit_usd_micro": str(expected_net_profit_micro),
            "capture_evidence_id": str(evidence["evidence_id"]),
            "quote_id": str(evidence["quote_id"]),
            "simulation_evidence": dict(simulation),
            "economics_status": "quote_and_simulation_verified",
            "economics_source": str(evidence["source"]),
        }
        return (
            SimpleNamespace(
                id=str(opportunity.opportunity_id),
                route_id=route_id,
                strategy=str(opportunity.strategy_family),
                expected_profit_usd=gross_profit_micro / 1_000_000.0,
                capital_required_usd=capital_required_usd,
                meta=capture_metadata,
                route=SimpleNamespace(legs=legs),
            ),
            "capture_evidence_verified",
        )

    def flash_arb_opportunities(self) -> List[Any]:
        """Translate only admitted, explicitly validated MEV candidates."""
        out: List[Any] = []
        for entry in list((self._last or {}).get("items") or []):
            if not isinstance(entry, dict):
                continue
            candidate = entry.get("opportunity")
            admission = entry.get("admission")
            if not isinstance(candidate, dict) or not isinstance(admission, dict):
                continue
            if str(candidate.get("engine_type") or "") != "mev_search":
                continue
            if not bool(admission.get("allowed", False)):
                continue
            if str(entry.get("capture_status") or "") != "evidence_backed":
                continue
            if not isinstance(entry.get("capture"), dict):
                continue
            try:
                engine_candidate = EngineOpportunity(**candidate)
            except (TypeError, ValueError):
                continue
            opportunity = opportunity_from_engine_candidate(engine_candidate)
            if opportunity is not None:
                out.append(opportunity)
        return out

    def _evaluate_capture(
        self,
        opportunity: EngineOpportunity,
        *,
        chain_id: int,
        regime: str,
        public_mode: bool,
    ) -> tuple[Any | None, str, str]:
        if self.capture_engine is None:
            return None, "unavailable", "capture_engine_unavailable"
        capture_input, evidence_reason = self._evidence_backed_capture_opp(
            opportunity, chain_id=chain_id
        )
        if capture_input is None:
            return None, "research_only", evidence_reason
        try:
            capture = self.capture_engine.evaluate(
                capture_input,
                chain_id=chain_id,
                regime=regime,
                public_mode=public_mode,
                force_send_mode=(
                    "PRIVATE"
                    if bool(capture_input.meta.get("private_send_preference"))
                    else ""
                ),
            )
        except (AttributeError, KeyError, TypeError, ValueError, OverflowError, RuntimeError):
            return None, "evaluation_failed", "capture_evaluation_failed"
        if capture is None:
            return None, "evaluation_failed", "capture_evaluation_failed"
        return capture, "evidence_backed", "capture_evaluated"

    def scan(
        self,
        *,
        chain: str,
        chain_id: int,
        regime: str,
        quotes: List[Dict[str, Any]],
        funding_rows: List[Dict[str, Any]],
        dex_prices: Dict[str, float],
        dex_depths: Dict[str, float],
        venue_inventory: Dict[str, Dict[str, float]],
        bridge_spreads: List[Dict[str, Any]],
        bridge_quotes: Dict[str, Dict[str, Any]],
        chain_inventory: Dict[str, float],
        mev_state: Dict[str, Any],
        base_opportunities: List[Any],
        meta_candidates: List[Dict[str, Any]],
        treasury_state: Dict[str, Any] | None = None,
        public_mode: bool = False,
    ) -> Dict[str, Any]:
        treasury_state = dict(treasury_state or {})
        items: List[EngineOpportunity] = []
        items.extend(
            self.cross_cex_dex.scan(
                quotes=quotes,
                dex_prices=dex_prices,
                dex_depths=dex_depths,
                venue_inventory=venue_inventory,
                chain=chain,
                chain_id=chain_id,
                regime=regime,
            )
        )
        items.extend(
            self.funding.scan(
                funding_rows=funding_rows, chain=chain, chain_id=chain_id, regime=regime
            )
        )
        items.extend(
            self.cross_chain.scan(
                spreads=bridge_spreads,
                chain_inventory=chain_inventory,
                bridge_quotes=bridge_quotes,
                regime=regime,
            )
        )
        items.extend(
            self.mev.search(
                mev_state=mev_state,
                base_opportunities=base_opportunities,
                regime=regime,
                chain=chain,
                chain_id=chain_id,
            )
        )
        for row in list(meta_candidates or [])[:5]:
            pred = predict_candidate_success(
                candidate=row, memory_rows=list(meta_candidates or []), regime=regime
            )
            items.append(
                EngineOpportunity(
                    opportunity_id=f"auto-strategy:{row.get('id')}",
                    engine_type="auto_strategy_generator",
                    strategy_family=str(row.get("strategy_family") or "auto_generated_strategy"),
                    route_family=f"auto_strategy_generator|{row.get('strategy_family') or 'generated'}",
                    chain=chain,
                    chain_id=chain_id,
                    expected_profit_usd=float(max(0.0, float(row.get("score") or 0.0))),
                    expected_realized_profit_usd=float(max(0.0, float(row.get("score") or 0.0)))
                    * float(pred.get("predicted_success") or 0.0),
                    capital_required_usd=25.0,
                    inventory_requirements={},
                    confidence=float(pred.get("predicted_success") or 0.0),
                    regime=regime,
                    latency_sensitivity=0.10,
                    risk_flags=["generated_strategy"],
                    lifecycle_eligibility="sandbox",
                    policy_eligibility="observe_only",
                    venues=[],
                    metadata={
                        "candidate_id": row.get("id"),
                        "prediction": pred,
                        "lifecycle_stage": row.get("lifecycle_stage"),
                    },
                )
            )
        items = apply_engine_budgets(items)
        items = apply_interference_controls(items)
        entries: List[Dict[str, Any]] = []
        for opp in items:
            tel_pts = self._telemetry_points(opp.engine_type)
            cal_pts = self._calibration_points(opp.engine_type)
            admission = self.governor.decide(
                opportunity=opp,
                env_mode="live" if not public_mode else "paper",
                telemetry_points=tel_pts,
                calibration_points=cal_pts,
                treasury_state=treasury_state,
            )
            capture = None
            capture_status = "not_admitted"
            capture_reason = "engine_admission_denied"
            if admission.allowed:
                capture, capture_status, capture_reason = self._evaluate_capture(
                    opp,
                    chain_id=chain_id,
                    regime=regime,
                    public_mode=public_mode,
                )
            entry = {
                "opportunity": opp.to_dict(),
                "admission": admission.to_dict(),
                "capital_limits": engine_capital_limits(
                    engine_type=opp.engine_type, treasury_state=treasury_state
                ),
                "capture": capture.to_dict() if capture is not None else None,
                "capture_status": capture_status,
                "capture_reason_code": capture_reason,
            }
            entries.append(entry)
            if self.telemetry_service is not None:
                self.telemetry_service.record(
                    "engine_decision",
                    {
                        "engine_type": opp.engine_type,
                        "route_family": opp.route_family,
                        "strategy_family": opp.strategy_family,
                        "regime": regime,
                        "projected_realized_edge_usd": float(opp.expected_realized_profit_usd),
                        "actual_realized_edge_usd": 0.0,
                        "lane": str(((capture or {}).lane.value) if capture is not None else ""),
                        "mode": str(admission.mode),
                    },
                    chain=chain,
                )
        self._last = {
            "items": entries,
            "capabilities": self.registry.snapshot(),
            "summary": self.metrics.summarize(
                self.telemetry_service.store.filter(limit=500, event_type="engine_outcome")
                if self.telemetry_service is not None
                else []
            ),
        }
        return self._last

    def state(self) -> Dict[str, Any]:
        return dict(self._last or {"items": []})
