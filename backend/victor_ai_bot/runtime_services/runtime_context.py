from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any, Dict, List, Mapping

from ..execution_capture.pending_state_context import build_pending_state_context
from ..deploy_mode import is_public_mode, public_broadcast_override_enabled


def _safe_dict(x: Any) -> Dict[str, Any]:
    return dict(x or {}) if isinstance(x, dict) else {}


@dataclass(frozen=True)
class PendingStateSnapshot:
    rows: List[Dict[str, Any]]
    context: Dict[str, Any]

    @property
    def summary(self) -> Dict[str, Any]:
        ctx = self.context if isinstance(self.context, dict) else {}
        return dict(ctx.get("summary") or {})


@dataclass(frozen=True)
class RuntimeDecisionContext:
    wealth_goal: Dict[str, Any]
    drawdown_state: Dict[str, Any]
    kill_switch_state: Dict[str, Any]
    treasury_state: Dict[str, Any]


@dataclass(frozen=True)
class RuntimeAccessSnapshot:
    chain_id: int
    regime: str
    public_mode: bool
    force_send_mode: str
    wealth_goal: Dict[str, Any]
    drawdown_state: Dict[str, Any]
    kill_switch_state: Dict[str, Any]
    treasury_state: Dict[str, Any]


def build_runtime_access_snapshot(runtime: Any) -> RuntimeAccessSnapshot:
    decision = build_runtime_decision_context(runtime)
    chain = getattr(getattr(runtime, "cfg", None), "chain", None)
    regime = str(_safe_dict(getattr(runtime, "_market_regime", {})).get("regime") or "balanced")
    return RuntimeAccessSnapshot(
        chain_id=int(getattr(chain, "chain_id", 0) or 0),
        regime=regime,
        public_mode=public_mode_for_capture(runtime),
        force_send_mode=force_send_mode(runtime),
        wealth_goal=dict(decision.wealth_goal),
        drawdown_state=dict(decision.drawdown_state),
        kill_switch_state=dict(decision.kill_switch_state),
        treasury_state=dict(decision.treasury_state),
    )


def build_runtime_decision_context_from_snapshot(
    snapshot: RuntimeAccessSnapshot,
) -> RuntimeDecisionContext:
    return RuntimeDecisionContext(
        wealth_goal=dict(snapshot.wealth_goal),
        drawdown_state=dict(snapshot.drawdown_state),
        kill_switch_state=dict(snapshot.kill_switch_state),
        treasury_state=dict(snapshot.treasury_state),
    )


def _safe_mapping(x: Any) -> Mapping[str, Any]:
    return x if isinstance(x, Mapping) else {}


def _wealth_goal_unavailable(reason_code: str) -> Dict[str, Any]:
    return {
        "ok": False,
        "status": "unavailable",
        "reason_code": str(reason_code),
        "_wealth_goal_status": "unavailable",
        "_wealth_goal_reason_code": str(reason_code),
    }


def _normalize_wealth_goal_payload(payload: Any) -> Dict[str, Any]:
    if not isinstance(payload, dict):
        return _wealth_goal_unavailable("wealth_goal_state_invalid")
    normalized = dict(payload)
    state = payload.get("state")
    has_legacy_state = "ok" not in payload and isinstance(state, dict) and bool(state)
    if payload.get("ok") is True or has_legacy_state:
        if not isinstance(state, dict) or not state:
            return _wealth_goal_unavailable("wealth_goal_state_empty")
        merged_state = dict(payload.get("goal") or {}) if isinstance(payload.get("goal"), dict) else {}
        merged_state.update(state)
        normalized["state"] = merged_state
        normalized["_wealth_goal_status"] = "available"
        return normalized
    reason_code = str(
        payload.get("reason_code") or payload.get("error") or "wealth_goal_state_unavailable"
    )
    status = "unconfigured" if reason_code == "treasury_goal_unavailable" else "unavailable"
    normalized["_wealth_goal_status"] = status
    normalized["_wealth_goal_reason_code"] = reason_code
    return normalized


def _load_wealth_goal_state(runtime: Any) -> Dict[str, Any]:
    service = getattr(runtime, "_wealth_goal_service", None)
    if service is None:
        return _wealth_goal_unavailable("wealth_goal_service_unavailable")
    state_method = getattr(service, "state", None)
    snapshot_method = getattr(service, "snapshot", None)
    try:
        if callable(state_method):
            payload = state_method(runtime)
        elif callable(snapshot_method):
            payload = snapshot_method()
        else:
            return _wealth_goal_unavailable("wealth_goal_state_method_unavailable")
    except (AttributeError, KeyError, OSError, RuntimeError, TypeError, ValueError):
        return _wealth_goal_unavailable("wealth_goal_state_failed")
    return _normalize_wealth_goal_payload(payload)


@dataclass(frozen=True)
class AdmissionContext:
    chain_id: int
    regime: str
    public_mode: bool
    force_send_mode: str
    pending: PendingStateSnapshot
    decision: RuntimeDecisionContext

    @property
    def pending_state(self) -> List[Dict[str, Any]]:
        return list(self.pending.rows)

    @property
    def pending_context(self) -> Dict[str, Any]:
        return dict(self.pending.context)

    @property
    def wealth_goal(self) -> Dict[str, Any]:
        return dict(self.decision.wealth_goal)

    @property
    def drawdown_state(self) -> Dict[str, Any]:
        return dict(self.decision.drawdown_state)

    @property
    def kill_switch_state(self) -> Dict[str, Any]:
        return dict(self.decision.kill_switch_state)

    @property
    def treasury_state(self) -> Dict[str, Any]:
        return dict(self.decision.treasury_state)


@dataclass(frozen=True)
class WealthGoalSignals:
    current_return_pct: float
    fund_stage: str
    drawdown_pct: float
    risk_posture: str
    hard_stop: bool
    kill_switch: bool
    capital_base_usd: float
    settled_pnl_usd: float
    settled_pnl_available: bool
    capital_base_source: str
    stability_score: float
    execution_realism_score: float
    risk_score: float
    false_admission_rate: float
    false_drop_rate: float


def public_mode_for_capture(_: Any) -> bool:
    return bool(is_public_mode() and not public_broadcast_override_enabled())


def force_send_mode(runtime: Any) -> str:
    try:
        cc = getattr(runtime, "_cc", None)
        controls = getattr(cc, "controls", None) if cc is not None else None
        return str(getattr(controls, "force_send_mode", "") or "")
    except (AttributeError, KeyError, TypeError, ValueError):
        return ""


def pending_state_for_opp(runtime: Any, opp: Any) -> List[Dict[str, Any]]:
    try:
        if (
            hasattr(runtime, "_pending_state_for_opp")
            and str(getattr(runtime.__class__, "__module__", "")) != "victor_ai_bot.runtime_legacy"
        ):
            rows = runtime._pending_state_for_opp(opp)
            if isinstance(rows, list):
                return rows[:8]
    except (AttributeError, KeyError, TypeError, ValueError):
        pass
    try:
        ctx = build_pending_state_context(runtime=runtime, opp=opp, existing=[])
        return list(ctx.get("rows") or [])[:8]
    except (AttributeError, KeyError, TypeError, ValueError):
        return []


def pending_state_context_for_opp(runtime: Any, opp: Any) -> Dict[str, Any]:
    try:
        if (
            hasattr(runtime, "_pending_state_context_for_opp")
            and str(getattr(runtime.__class__, "__module__", "")) != "victor_ai_bot.runtime_legacy"
        ):
            ctx = runtime._pending_state_context_for_opp(opp)
            if isinstance(ctx, dict):
                return ctx
    except (AttributeError, KeyError, TypeError, ValueError):
        pass
    try:
        existing = pending_state_for_opp(runtime, opp)
        return build_pending_state_context(runtime=runtime, opp=opp, existing=existing)
    except (AttributeError, KeyError, TypeError, ValueError):
        return {"rows": pending_state_for_opp(runtime, opp), "summary": {"count": 0, "sources": []}}


def build_pending_state_snapshot(runtime: Any, opp: Any) -> PendingStateSnapshot:
    rows = pending_state_for_opp(runtime, opp)
    context = pending_state_context_for_opp(runtime, opp)
    if not isinstance(context, dict):
        context = {}
    if "rows" not in context:
        context = {**context, "rows": list(rows)}
    return PendingStateSnapshot(rows=list(rows), context=dict(context))


def build_runtime_decision_context(runtime: Any) -> RuntimeDecisionContext:
    wealth_goal = _load_wealth_goal_state(runtime)
    drawdown_state: Dict[str, Any] = {}
    kill_switch_state: Dict[str, Any] = {}
    treasury_state: Dict[str, Any] = {}
    try:
        drawdown_state = runtime.drawdown_state() if hasattr(runtime, "drawdown_state") else {}
    except (AttributeError, KeyError, TypeError, ValueError):
        drawdown_state = {}
    try:
        kill_switch_state = (
            runtime.kill_switch_state() if hasattr(runtime, "kill_switch_state") else {}
        )
    except (AttributeError, KeyError, TypeError, ValueError):
        kill_switch_state = {}
    try:
        treasury_state = (
            runtime.capital_engine_state() if hasattr(runtime, "capital_engine_state") else {}
        )
    except (AttributeError, KeyError, TypeError, ValueError):
        treasury_state = {}
    return RuntimeDecisionContext(
        wealth_goal=dict(wealth_goal or {}),
        drawdown_state=dict(drawdown_state or {}),
        kill_switch_state=dict(kill_switch_state or {}),
        treasury_state=dict(treasury_state or {}),
    )


def build_admission_context(
    runtime: Any, opp: Any, *, snapshot: RuntimeAccessSnapshot | None = None
) -> AdmissionContext:
    pending = build_pending_state_snapshot(runtime, opp)
    snap = snapshot or build_runtime_access_snapshot(runtime)
    decision = build_runtime_decision_context_from_snapshot(snap)
    return AdmissionContext(
        chain_id=int(snap.chain_id or 0),
        regime=str(snap.regime or "balanced"),
        public_mode=bool(snap.public_mode),
        force_send_mode=str(snap.force_send_mode or ""),
        pending=pending,
        decision=decision,
    )


def _runtime_state_mapping(runtime: Any, method_name: str) -> Dict[str, Any]:
    try:
        reader = getattr(runtime, method_name, None)
        return _safe_dict(reader()) if callable(reader) else {}
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        return {}


def _settled_usd_profit(runtime: Any) -> tuple[float, bool]:
    try:
        bankroll = getattr(runtime, "_bankroll", None)
        state = getattr(bankroll, "state", None)
        receipt_id = str(
            getattr(state, "last_settled_receipt_id", "")
            or getattr(state, "last_settled_transaction_id", "")
            or getattr(state, "last_settled_tx_hash", "")
            or ""
        ).strip()
        value = float(getattr(state, "realized_pnl_usd"))
        if not receipt_id or not math.isfinite(value):
            return 0.0, False
        return value, True
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        return 0.0, False


def _explicit_capital_base_usd(capital: Mapping[str, Any]) -> tuple[float, str]:
    engine = _safe_dict(_safe_dict(capital).get("capital_engine"))
    summary = _safe_dict(_safe_dict(capital).get("capital_summary"))
    candidates = (
        (engine, "capital_base_usd"),
        (engine, "capitalBaseUsd"),
        (engine, "estimated_capital_usd"),
        (engine, "estimatedCapitalUsd"),
        (summary, "capital_base_usd"),
        (summary, "capitalBaseUsd"),
        (summary, "estimated_capital_usd"),
        (summary, "estimatedCapitalUsd"),
    )
    for source, key in candidates:
        raw = source.get(key)
        if raw in (None, ""):
            continue
        try:
            value = float(raw)
        except (TypeError, ValueError, OverflowError):
            continue
        if math.isfinite(value) and value > 0.0:
            return value, key
    return 0.0, ""


def _wealth_goal_stability(
    *, false_admission_rate: float, false_drop_rate: float, risk_score: float, drawdown_pct: float
) -> float:
    score = 0.75
    score -= min(0.25, false_admission_rate * 0.20)
    score -= min(0.20, false_drop_rate * 0.20)
    score -= min(0.20, risk_score * 0.15)
    score -= min(0.25, drawdown_pct / 20.0)
    return max(0.05, min(1.0, score))


def _endpoint_realism_score(endpoint_quality: Mapping[str, Any]) -> float:
    try:
        lanes = _safe_dict(endpoint_quality).get("lanes") or {}
        scores: List[float] = []
        for bucket in lanes.values():
            if not isinstance(bucket, dict):
                continue
            rows = list(bucket.get("endpoints") or []) + list(bucket.get("relays") or [])
            for row in rows[:2]:
                if isinstance(row, dict):
                    scores.append(float(row.get("score") or row.get("quality") or 0.0))
        if scores:
            measured = max(0.05, min(1.0, sum(scores) / len(scores)))
            return 0.45 * 0.70 + 0.55 * measured
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        pass
    return 0.70


def _route_realism_score(live: Mapping[str, Any], current: float) -> float:
    try:
        items = list(_safe_dict(live).get("items") or [])[:8]
        if not items:
            return current
        executable = 0.0
        fragility = 0.0
        count = 0
        for item in items:
            if not isinstance(item, dict):
                continue
            count += 1
            executable += 1.0 if bool(item.get("routeExecutable", True)) else 0.0
            adversarial = _safe_dict(item.get("adversarial"))
            fragility += (
                float(adversarial.get("staleProbability") or 0.0) * 0.5
                + float(adversarial.get("interferenceProbability") or 0.0) * 0.5
            )
        if count:
            executable /= count
            fragility /= count
            measured = max(0.05, min(1.0, executable * (1.0 - fragility)))
            return 0.50 * current + 0.50 * measured
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        pass
    return current


def build_wealth_goal_signals(runtime: Any) -> WealthGoalSignals:
    fund = _runtime_state_mapping(runtime, "fund_summary_state")
    drawdown = _runtime_state_mapping(runtime, "drawdown_state")
    kill_switch = _runtime_state_mapping(runtime, "kill_switch_state")
    capital = _runtime_state_mapping(runtime, "capital_engine_state")
    live = _runtime_state_mapping(runtime, "execution_live_state")
    endpoint_quality = _runtime_state_mapping(runtime, "endpoint_quality_state")

    health = _safe_dict(fund.get("health") or fund)
    risk_score = float(health.get("riskScore") or 0.0)
    false_admission = float(health.get("falseAdmissionRate") or 0.0)
    false_drop = float(health.get("falseDropRate") or 0.0)
    fund_stage = str(health.get("fundStage") or health.get("fund_stage") or "unknown")
    risk_posture = str(health.get("riskPosture") or health.get("risk_posture") or "balanced")

    settled_pnl_usd, settled_available = _settled_usd_profit(runtime)
    capital_base_usd, capital_source = _explicit_capital_base_usd(capital)
    current_return_pct = 0.0
    if settled_available and capital_base_usd > 0.0:
        current_return_pct = (settled_pnl_usd / capital_base_usd) * 100.0
        settled_available = math.isfinite(current_return_pct)
        if not settled_available:
            current_return_pct = 0.0

    drawdown_pct = float(drawdown.get("drawdownPct") or 0.0)
    hard_stop = bool(_safe_dict(drawdown.get("hardStop")).get("active"))
    kill_active = bool(kill_switch.get("suppressions"))

    stability = _wealth_goal_stability(
        false_admission_rate=false_admission,
        false_drop_rate=false_drop,
        risk_score=risk_score,
        drawdown_pct=drawdown_pct,
    )
    realism = _route_realism_score(
        live,
        _endpoint_realism_score(endpoint_quality),
    )
    return WealthGoalSignals(
        current_return_pct=round(current_return_pct, 6),
        fund_stage=fund_stage,
        drawdown_pct=round(drawdown_pct, 6),
        risk_posture=risk_posture,
        hard_stop=hard_stop,
        kill_switch=kill_active,
        capital_base_usd=round(capital_base_usd, 6),
        settled_pnl_usd=round(settled_pnl_usd, 8),
        settled_pnl_available=bool(settled_available and capital_base_usd > 0.0),
        capital_base_source=capital_source,
        stability_score=round(stability, 6),
        execution_realism_score=round(realism, 6),
        risk_score=round(risk_score, 6),
        false_admission_rate=round(false_admission, 6),
        false_drop_rate=round(false_drop, 6),
    )


@dataclass(frozen=True)
class ExecutionRuntimeSignals:
    base_borrow_amount: int
    gas_mode: str
    send_mode: str
    route_amount_candidates: List[int]
    controls: Any


def build_execution_runtime_signals(runtime: Any) -> ExecutionRuntimeSignals:
    cfg_exec = getattr(getattr(runtime, "cfg", None), "execution", None)
    base = int(getattr(cfg_exec, "base_borrow_amount", "0") or "0")
    gas_mode = str(getattr(cfg_exec, "gas_mode", "standard") or "standard")
    send_mode = str(getattr(cfg_exec, "send_mode", "public") or "public")
    chain = getattr(getattr(runtime, "cfg", None), "chain", None)
    candidates: List[int] = []
    for collection_name in ("v3_pairs", "curve_pools", "balancer_pools"):
        collection = list(getattr(chain, collection_name, []) or [])
        for row in collection[:24]:
            if not isinstance(row, dict):
                continue
            try:
                amount_in = int(row.get("amount_in", 0) or 0)
            except (TypeError, ValueError):
                amount_in = 0
            if amount_in > 0:
                candidates.append(amount_in)
    controls = getattr(getattr(runtime, "_cc", None), "controls", None)
    return ExecutionRuntimeSignals(
        base_borrow_amount=base,
        gas_mode=gas_mode,
        send_mode=send_mode,
        route_amount_candidates=candidates,
        controls=controls,
    )
