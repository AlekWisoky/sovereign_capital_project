from __future__ import annotations

from types import SimpleNamespace

from victor_ai_bot.engine_control.admission_governor import EngineAdmissionGovernor
from victor_ai_bot.engine_control.capability_registry import default_engine_capability_registry
from victor_ai_bot.engine_control.models import EngineOpportunity
from victor_ai_bot.runtime_services.capital_admission_service import PreTradeCapitalAdmission
from victor_ai_bot.runtime_services.institutional_sizing_runtime import (
    InstitutionalSizingAdmissionService,
)
from victor_ai_bot.treasury.engine_capital_policy import engine_capital_limits


# This slice verifies context/lineage wiring only; canonical admission remains authoritative.
def _runtime():
    runtime = SimpleNamespace(
        capital_engine_state=lambda: {
            "status": "ok",
            "freshness_class": "fresh",
            "authority_id": "cap-auth-runtime",
            "deployable_usd": 2_000_000.0,
        },
        _internal_prime=SimpleNamespace(
            snapshot=lambda: {
                "stateReady": True,
                "capacityUsd": 10_000_000.0,
                "utilization": 0.10,
                "reservedCollateralUsd": 0.0,
                "familyExposure": {"flash_arb": 0.0},
            }
        ),
        _wealth_goal_service=None,
        cfg=SimpleNamespace(execution=SimpleNamespace(live_authority=False)),
    )

    def wealth_goal_state(supplied_runtime):
        assert supplied_runtime is runtime
        return {
            "ok": True,
            "goal": {
                "target_return_percentage": 9.0,
                "risk_tolerance": "moderate",
                "max_drawdown_pct": 10.0,
                "capital_commitment_pct": 25.0,
            },
            "state": {
                "targetReturnPct": 9.0,
                "currentReturnPct": 3.0,
                "capitalCommitmentPct": 25.0,
                "aggressivenessCap": 0.72,
                "maxDrawdownPct": 10.0,
                "drawdownPct": 1.0,
                "timeframeDays": 30,
                "goalStatus": "active",
                "pacing": "measured",
            },
        }

    runtime._wealth_goal_service = SimpleNamespace(state=wealth_goal_state)
    return runtime


def _opp():
    return SimpleNamespace(
        id="opp-runtime-1",
        route_id="route-runtime-1",
        meta={
            "strategy_family": "flash_arb",
            "entry_notional_usd": 250_000.0,
            "margin_ratio": 0.04,
            "capture": {
                "metadata": {
                    "depth_usd": 600_000.0,
                    "pool_depth_cap_usd": 500_000.0,
                    "simulation_confidence": 0.92,
                    "freshness_score": 0.95,
                    "venue_reliability_score": 0.90,
                    "endpoint_selection": {
                        "pipeline_latency_ms": 250.0,
                        "pressure": 0.15,
                        "endpoint_quality": 0.90,
                    },
                }
            },
            "unit_econ": {"entry_notional_usd": 250_000.0},
        },
        confidence=0.92,
        expected_profit_usd=120.0,
    )


def _admitted_result():
    return PreTradeCapitalAdmission(
        allowed=True,
        reason_code="ok",
        strategy_family="flash_arb",
        capital_source="flashloan",
        requested_notional_usd=250_000.0,
        projected_realized_edge_usd=120.0,
        confidence=0.92,
        details={},
    )


def test_runtime_adapter_materializes_authoritative_capital_and_prime_context(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.institutional_sizing_runtime.CapitalAdmissionService.evaluate",
        lambda self, runtime, opp, decision=None: _admitted_result(),
    )

    result = InstitutionalSizingAdmissionService().evaluate(
        _runtime(), _opp(), decision=SimpleNamespace(size_mult=1.0, borrow_mult=1.0)
    )

    record = result.details["institutionalSizing"]
    assert record["valid"] is True
    contract = record["contract"]
    assert contract["capital"]["source"] == "capital_engine_state"
    assert contract["capital"]["authority_id"] == "cap-auth-runtime"
    assert contract["capital"]["prime_available"] is True
    assert contract["capital"]["prime_capacity_usd"] == 10_000_000.0
    assert contract["requested_notional_usd"] == 250_000.0
    assert contract["wealth_goal"]["target_return_pct"] == 9.0
    assert contract["wealth_goal"]["current_return_pct"] == 3.0
    assert contract["wealth_goal"]["aggressiveness_cap"] == 0.72
    assert contract["wealth_goal"]["capital_commitment_pct"] == 25.0
    assert "wealth_goal_aggressiveness" in record["sizing"]["constraints_applied"]
    assert record["sizing"]["approved_notional_usd"] <= 150_000.0
    assert record["behavior_change"] == "none"


def test_runtime_adapter_does_not_replace_existing_admission_result(monkeypatch):
    expected = _admitted_result()
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.institutional_sizing_runtime.CapitalAdmissionService.evaluate",
        lambda self, runtime, opp, decision=None: expected,
    )

    result = InstitutionalSizingAdmissionService().evaluate(_runtime(), _opp())

    assert result.allowed is expected.allowed
    assert result.reason_code == expected.reason_code
    assert result.strategy_family == expected.strategy_family
    assert result.capital_source == expected.capital_source
    assert result.requested_notional_usd == expected.requested_notional_usd


def test_runtime_adapter_propagates_kernel_sizing_identity(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.institutional_sizing_runtime.CapitalAdmissionService.evaluate",
        lambda self, runtime, opp, decision=None: _admitted_result(),
    )
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.institutional_sizing_runtime.build_institutional_sizing_contract",
        lambda **_: SimpleNamespace(validate=lambda: (True, ()), to_dict=lambda: {}),
    )
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.institutional_sizing_runtime.calculate_institutional_size",
        lambda contract: SimpleNamespace(
            sizing_id="size-kernel-1",
            approved_notional_usd=200_000.0,
            approved_borrow_amount_raw=None,
            execution_notional_usd=None,
            quote_id=None,
            constraints_applied=["family_cap"],
            downsize_reasons=["family_cap"],
            capital_utilization=0.10,
        ),
    )

    opp = _opp()
    decision = SimpleNamespace(metadata={})
    result = InstitutionalSizingAdmissionService().evaluate(_runtime(), opp, decision=decision)

    assert result.details["institutionalSizing"]["sizing"]["sizing_id"] == "size-kernel-1"
    assert opp.meta["sizing_id"] == "size-kernel-1"
    assert opp.meta["canonical_lineage"]["sizing_id"] == "size-kernel-1"
    assert decision.metadata["sizing_id"] == "size-kernel-1"
    assert result.details["institutionalSizing"]["sizing"]["execution_notional_usd"] is None
    assert result.details["institutionalSizing"]["sizing"]["quote_id"] is None


def _unit_boundary_opportunity() -> EngineOpportunity:
    return EngineOpportunity(
        opportunity_id="issue94-unit-boundary",
        engine_type="funding_arb",
        strategy_family="funding_arb",
        route_family="funding",
        chain="ethereum",
        chain_id=1,
        expected_profit_usd=500.0,
        expected_realized_profit_usd=450.0,
        capital_required_usd=100.0,
        inventory_requirements={},
        confidence=0.95,
        regime="normal",
        latency_sensitivity=0.2,
        lifecycle_eligibility="paper",
        policy_eligibility="observe_only",
    )


def test_admission_never_treats_raw_wei_as_usd():
    result = EngineAdmissionGovernor(default_engine_capability_registry()).decide(
        opportunity=_unit_boundary_opportunity(),
        env_mode="paper",
        telemetry_points=30,
        calibration_points=10,
        treasury_state={
            "capital_engine": {"deployable_bankroll_wei": 1_000_000_000_000_000_000_000_000}
        },
    )

    assert result.allowed is False
    assert result.reason == "capital_economic_value_unavailable"
    assert result.max_capital_usd == 0.0
    assert result.max_size_mult == 0.0


def test_admission_uses_only_explicit_deployable_usd():
    result = EngineAdmissionGovernor(default_engine_capability_registry()).decide(
        opportunity=_unit_boundary_opportunity(),
        env_mode="paper",
        telemetry_points=30,
        calibration_points=10,
        treasury_state={"capital_engine": {"deployable_usd": 1_000.0}},
    )

    assert result.allowed is True
    assert result.max_capital_usd == 220.0
    assert result.details["economic_value_source"] == "capital_engine.deployable_usd"


def test_engine_capital_limits_do_not_convert_raw_wei_to_usd():
    result = engine_capital_limits(
        engine_type="funding_arb",
        treasury_state={
            "capital_engine": {
                "deployable_bankroll_wei": 5_000_000_000_000_000_000,
                "family_allocations_wei": {"funding_arb": 1_000_000_000_000_000_000},
            }
        },
    )

    assert result["deployable_capital_usd"] == 0.0
    assert result["family_capital_usd"] == 0.0
    assert result["economic_value_source"] == "unavailable"
    assert result["family_economic_value_source"] == "unavailable"


def test_engine_capital_limits_accept_explicit_usd_values():
    result = engine_capital_limits(
        engine_type="funding_arb",
        treasury_state={
            "capital_engine": {
                "deployable_usd": 1_500_000.0,
                "family_allocations_usd": {"funding_arb": 500_000.0},
            }
        },
    )

    assert result["deployable_capital_usd"] == 1_500_000.0
    assert result["family_capital_usd"] == 500_000.0
    assert result["economic_value_source"] == "capital_engine.deployable_usd"
    assert result["family_economic_value_source"] == "capital_engine.family_allocations_usd"

def test_runtime_adapter_blocks_explicit_zero_commitment_end_to_end(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.institutional_sizing_runtime.CapitalAdmissionService.evaluate",
        lambda self, runtime, opp, decision=None: _admitted_result(),
    )
    runtime = _runtime()
    original_state = runtime._wealth_goal_service.state
    def zero_commitment_state(supplied_runtime):
        payload = original_state(supplied_runtime)
        payload["goal"]["capital_commitment_pct"] = 0.0
        payload["state"]["capitalCommitmentPct"] = 0.0
        return payload
    runtime._wealth_goal_service.state = zero_commitment_state
    opportunity = _opp()
    result = InstitutionalSizingAdmissionService().evaluate(runtime, opportunity)
    record = result.details["institutionalSizing"]
    assert record["valid"] is True
    assert record["contract"]["wealth_goal"]["capital_commitment_pct"] == 0.0
    assert record["sizing"]["approved_notional_usd"] == 0.0
    assert result.allowed is False
    assert result.reason_code == "wealth_goal_commitment_zero"


def test_runtime_adapter_distinguishes_wealth_goal_service_failure(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.institutional_sizing_runtime.CapitalAdmissionService.evaluate",
        lambda self, runtime, opp, decision=None: _admitted_result(),
    )
    runtime = _runtime()
    runtime._wealth_goal_service.state = lambda _runtime: (_ for _ in ()).throw(RuntimeError("storage unavailable"))
    opportunity = _opp()
    result = InstitutionalSizingAdmissionService().evaluate(runtime, opportunity)
    record = result.details["institutionalSizing"]
    assert record["contract"]["wealth_goal"]["availability_status"] == "unavailable"
    assert "wealth_goal_unavailable" in record["errors"]
    assert result.allowed is False
    assert result.reason_code == "wealth_goal_unavailable"
    assert "sizing_id" not in opportunity.meta


def test_runtime_adapter_keeps_unconfigured_goal_distinct_from_service_failure(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.institutional_sizing_runtime.CapitalAdmissionService.evaluate",
        lambda self, runtime, opp, decision=None: _admitted_result(),
    )
    runtime = _runtime()
    runtime._wealth_goal_service.state = lambda _runtime: {
        "ok": False, "status": "unavailable", "reason_code": "treasury_goal_unavailable"
    }
    result = InstitutionalSizingAdmissionService().evaluate(runtime, _opp())
    goal = result.details["institutionalSizing"]["contract"]["wealth_goal"]
    assert goal["availability_status"] == "unconfigured"
    assert goal["capital_commitment_pct"] == 25.0
    assert result.allowed is True

def test_institutional_sizing_rejects_success_payload_without_computed_wealth_state(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.institutional_sizing_runtime.CapitalAdmissionService.evaluate",
        lambda self, runtime, opp, decision=None: _admitted_result(),
    )
    runtime = _runtime()
    runtime._wealth_goal_service.state = lambda _runtime: {
        "ok": True, "goal": {"capital_commitment_pct": 0.0}
    }
    result = InstitutionalSizingAdmissionService().evaluate(runtime, _opp())
    record = result.details["institutionalSizing"]
    assert record["contract"]["wealth_goal"]["availability_status"] == "unavailable"
    assert result.allowed is False
    assert result.reason_code == "wealth_goal_unavailable"
