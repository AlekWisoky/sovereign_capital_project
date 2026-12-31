from victor_ai_bot.execution_capture.models import OpportunityEnvelope, SafeSizePoint


def _env():
    return OpportunityEnvelope(
        opportunity_id='opp-1',
        route_id='route-1',
        route_family='flashloan_atomic',
        expected_profit_usd=12.0,
        gas_estimate_usd=1.0,
        slippage_sensitivity=0.3,
        liquidity_fragility=0.4,
        latency_half_life_ms=900,
        mempool_copy_risk=0.3,
        venue_reliability_score=0.9,
        simulation_confidence=0.92,
        safe_size_curve=[
            SafeSizePoint(0.8, 6.0, 0.5, 0.2, 0.1),
            SafeSizePoint(1.0, 8.5, 0.8, 0.3, 0.2),
            SafeSizePoint(1.4, 12.0, 1.4, 0.7, 0.4),
            SafeSizePoint(2.0, 10.5, 2.8, 1.6, 0.9),
        ],
        failure_cost_estimate=2.0,
        freshness_score=0.95,
        private_send_preference=True,
        chain_id=1,
        token_path=['WETH', 'USDC'],
        venues=['univ3', 'curve'],
        metadata={},
    )



def _choose_sizing(**overrides):
    """Run the selector with one explicit, normalized available-goal fixture."""
    from victor_ai_bot.execution_capture.flashloan_sizing import choose_flashloan_size

    arguments = {
        "envelope": _env(),
        "requested_size_mult": 1.4,
        "route_plan": {"score": 0.95},
        "flashloan_resilience": {
            "reserve_distortion": 0.02,
            "provider_priority": ["aave"],
            "selected_provider": "aave",
        },
        "adversarial_state": {
            "interference_probability": 0.02,
            "stale_probability": 0.02,
            "post_ordering_realized_edge": 10.0,
        },
        "treasury_state": {"borrow_mult_target_cap": 4.0},
        "wealth_goal_state": {
            "_wealth_goal_status": "available",
            "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0},
        },
        "drawdown_state": {"drawdownPct": 0.0, "hardStop": {"active": False}},
        "kill_switch_state": {"suppressions": {}},
    }
    arguments.update(overrides)
    return choose_flashloan_size(**arguments)
