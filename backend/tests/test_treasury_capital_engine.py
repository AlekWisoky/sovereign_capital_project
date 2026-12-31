from types import SimpleNamespace

from victor_ai_bot.treasury.allocation_engine import allocate_capital
from victor_ai_bot.treasury.reinvestment import reinvestment_policy
from victor_ai_bot.treasury.metrics import capital_efficiency_metrics
from victor_ai_bot.treasury.runtime import TreasuryRuntime



def test_treasury_borrow_tiers_have_distinct_targets_under_one_absolute_cap():
    runtime = object.__new__(TreasuryRuntime)
    runtime.cfg = SimpleNamespace(borrow_mult_min=0.5, borrow_mult_cap=3.0)

    low = runtime._borrow_cap_target(aggressiveness_level="LOW", urgency_factor=0.0)
    moderate = runtime._borrow_cap_target(aggressiveness_level="MODERATE", urgency_factor=0.0)
    high = runtime._borrow_cap_target(aggressiveness_level="HIGH", urgency_factor=0.0)
    maximum = runtime._borrow_cap_target(aggressiveness_level="MAXIMUM", urgency_factor=0.0)

    assert (low, moderate, high, maximum) == (1.0, 1.15, 1.35, 1.6)
    assert maximum <= runtime.cfg.borrow_mult_cap


def test_treasury_tier_target_never_exceeds_absolute_cap_below_configured_minimum():
    runtime = object.__new__(TreasuryRuntime)
    runtime.cfg = SimpleNamespace(borrow_mult_min=0.5, borrow_mult_cap=0.2)
    for level in ("LOW", "MODERATE", "HIGH", "MAXIMUM"):
        assert runtime._borrow_cap_target(
            aggressiveness_level=level, urgency_factor=1.0
        ) == 0.2


def test_treasury_invalid_or_zero_absolute_cap_fails_closed():
    runtime = object.__new__(TreasuryRuntime)
    runtime.cfg = SimpleNamespace(borrow_mult_min=0.5, borrow_mult_cap=0.0)
    assert runtime._borrow_cap_target(
        aggressiveness_level="MAXIMUM", urgency_factor=1.0
    ) == 0.0


def test_capital_buckets_and_family_allocations():
    out = allocate_capital(
        estimated_capital_wei=1_000_000,
        drawdown_pct=3.0,
        regime="balanced",
        aggressiveness_level="MODERATE",
    )
    assert out["deployable_bankroll_wei"] > 0
    assert "flashloan_atomic" in out["family_allocations_wei"]


def test_reinvestment_policy_split():
    out = reinvestment_policy(
        reinvestable_profit_usd=1_000.0, aggressiveness_level="HIGH", auto_reinvest_enabled=True
    )
    assert out["reinvestment_budget_usd"] == 680.0
    assert out["reinvestment_execution_authorized"] is False

    disabled = reinvestment_policy(
        reinvestable_profit_usd=1_000.0, aggressiveness_level="LOW", auto_reinvest_enabled=False
    )
    assert disabled["reinvest_pct"] == 0.0
    assert disabled["advisory_reinvest_pct"] == 0.45
    assert disabled["reinvestment_budget_usd"] == 0.0
    assert disabled["reinvest_wei"] == 0


def test_capital_efficiency_metrics():
    out = capital_efficiency_metrics(
        realized_pnl_wei=500_000,
        deployed_capital_wei=2_000_000,
        at_risk_capital_wei=1_000_000,
        gas_cost_wei=100_000,
        utilization_rate=0.75,
        failures=1,
    )
    assert out["return_on_deployed_capital"] > 0
    assert out["idle_capital_ratio"] == 0.25
