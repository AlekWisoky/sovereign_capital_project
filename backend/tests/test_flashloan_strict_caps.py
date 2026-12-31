from dataclasses import replace

import pytest

from victor_ai_bot.execution_capture import flashloan_sizing as flashloan_sizing_module
from victor_ai_bot.execution_capture.models import SafeSizePoint
from tests._flashloan_sizing_support import _choose_sizing, _env


def test_flashloan_sizing_blocks_zero_wealth_goal_commitment():
    result = _choose_sizing(
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 0.0}}
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["reason_code"] == "wealth_goal_commitment_zero"


def test_flashloan_sizing_blocks_unavailable_wealth_goal_service():
    result = _choose_sizing(
        wealth_goal_state={"_wealth_goal_status": "unavailable", "_wealth_goal_reason_code": "wealth_goal_state_failed"}
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["reason_code"] == "wealth_goal_state_failed"


def test_flashloan_sizing_preserves_explicit_zero_treasury_cap():
    result = _choose_sizing(treasury_state={"borrow_mult_target_cap": 0.0})
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["treasury_borrow_cap"] == 0.0
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_never_raises_family_cap_to_minimum_candidate():
    env = replace(_env(), route_family="flash_arb|univ3>curve|WETH>USDC", metadata={"strategy_family": "flash_arb"})
    result = _choose_sizing(
        envelope=env,
        treasury_state={"borrow_mult_target_cap": 4.0, "capital_engine": {"family_targets": {"flashloan_atomic": 0.10}}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["family_budget_cap"] == pytest.approx(0.18)
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_never_raises_route_cap_to_minimum_candidate():
    result = _choose_sizing(
        route_plan={"score": 0.0},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"], "leg_states": [{"viable": True, "distortion": 0.50}]},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["route_viability_cap"] < 0.8
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_never_raises_distortion_cap_to_minimum_candidate():
    result = _choose_sizing(flashloan_resilience={"reserve_distortion": 0.80, "provider_priority": ["aave"]})
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["distortion_cap"] < 0.8
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_never_raises_fragility_cap_to_minimum_candidate():
    result = _choose_sizing(
        adversarial_state={"interference_probability": 1.0, "stale_probability": 0.0, "copy_risk": 0.0, "post_ordering_realized_edge": 10.0}
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["fragility_cap"] < 0.8
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_never_raises_wealth_cap_to_minimum_candidate():
    result = _choose_sizing(
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 1.0}}
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["hard_cap"] < 0.8
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_no_candidate_never_returns_positive_fallback_size():
    env = replace(_env(), safe_size_curve=[SafeSizePoint(0.8, 6.0, 0.5, 0.2, 0.1)])
    result = _choose_sizing(envelope=env, treasury_state={"borrow_mult_target_cap": 0.4})
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["candidates"] == []


@pytest.mark.parametrize("requested_size", [0.0, -0.1, float("nan"), float("inf")])
def test_flashloan_sizing_rejects_invalid_requested_size_without_defaulting_to_one(requested_size):
    result = _choose_sizing(requested_size_mult=requested_size)
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert "requested_size_invalid" in result["reason_codes"]


def test_flashloan_sizing_empty_safe_curve_has_no_synthetic_positive_candidate():
    result = _choose_sizing(envelope=replace(_env(), safe_size_curve=[]))
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["pool_depth_cap"] == 0.0
    assert result["candidates"] == []
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_pool_depth_cap_uses_actual_sub_tenth_curve_multiplier():
    env = replace(_env(), safe_size_curve=[
        SafeSizePoint(0.05, 5.0, 0.1, 0.05, 0.02),
        SafeSizePoint(0.08, 1.0, 0.1, 0.05, 0.02),
    ])
    result = _choose_sizing(envelope=env)
    assert result["pool_depth_cap"] == pytest.approx(0.08)
    assert result["size_mult"] <= result["pool_depth_cap"]


def test_flashloan_sizing_missing_wealth_goal_state_fails_closed():
    result = _choose_sizing(wealth_goal_state={})
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["reason_code"] == "wealth_goal_unavailable"


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("aggressivenessCap", float("nan")),
        ("aggressivenessCap", float("inf")),
        ("aggressivenessCap", -0.01),
        ("aggressivenessCap", "not-a-number"),
        ("capitalCommitmentPct", float("nan")),
        ("capitalCommitmentPct", float("inf")),
        ("capitalCommitmentPct", -0.01),
        ("capitalCommitmentPct", 100.01),
    ],
)
def test_flashloan_sizing_rejects_non_finite_or_out_of_range_wealth_goal_values(field, value):
    goal_state = {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}
    goal_state[field] = value
    result = _choose_sizing(wealth_goal_state={"_wealth_goal_status": "available", "state": goal_state})
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["reason_code"] == "wealth_goal_state_invalid"


def test_flashloan_sizing_preserves_zero_wealth_goal_commitment_reason():
    result = _choose_sizing(
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 0.0}}
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["reason_code"] == "wealth_goal_commitment_zero"


def test_flashloan_sizing_never_raises_provider_cap_to_minimum_candidate(monkeypatch):
    monkeypatch.setitem(flashloan_sizing_module._PROVIDER_LIMITS, "aave", 0.4)
    result = _choose_sizing()
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["provider_limit"] == pytest.approx(0.4)
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_keeps_pool_depth_as_a_strict_ceiling():
    env = replace(_env(), safe_size_curve=[
        SafeSizePoint(0.8, 6.0, 0.5, 0.2, 0.1),
        SafeSizePoint(0.2, 0.05, 0.5, 0.2, 0.1),
    ])
    result = _choose_sizing(envelope=env)
    assert result["pool_depth_cap"] == pytest.approx(0.2)
    assert result["size_mult"] <= result["pool_depth_cap"]
    assert result["allowed"] is False


def test_flashloan_sizing_exposes_effective_notional_under_every_strict_cap():
    result = _choose_sizing(requested_size_mult=1.0, treasury_state={"borrow_mult_target_cap": 3.0})
    expected = result["size_mult"] * result["borrow_mult"]
    assert result["effective_notional_mult"] == pytest.approx(expected)
    caps = [
        result["hard_cap"], result["provider_limit"], result["treasury_borrow_cap"],
        result["wealth_borrow_cap"], result["risk_borrow_cap"], result["family_budget_cap"],
        result["pool_depth_cap"], result["route_viability_cap"], result["distortion_cap"],
        result["fragility_cap"],
    ]
    if result["allowed"]:
        assert expected <= min(caps) + 1e-9


def test_flashloan_sizing_blocks_unregistered_provider_without_fallback():
    result = _choose_sizing(
        flashloan_resilience={
            "reserve_distortion": 0.02,
            "provider_priority": ["uniswap_flash"],
            "selected_provider": "uniswap_flash",
        }
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["reason_code"] == "flashloan_provider_unavailable"



@pytest.mark.parametrize(
    ("commitment_pct", "expected_cap"),
    [
        (1.0, 1.0 / 30.0),
        (10.0, 10.0 / 30.0),
        (25.0, 25.0 / 30.0),
        (30.0, 1.0),
    ],
)
def test_flashloan_wealth_cap_is_proportional_for_positive_commitments(commitment_pct, expected_cap):
    result = _choose_sizing(
        requested_size_mult=1.0,
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={
            "_wealth_goal_status": "available",
            "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": commitment_pct},
        },
    )
    assert result["wealth_borrow_cap"] == pytest.approx(expected_cap)
