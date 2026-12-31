from dataclasses import replace

import pytest

from victor_ai_bot.execution_capture import flashloan_sizing as flashloan_sizing_module
from victor_ai_bot.execution_capture.flashloan_sizing import choose_flashloan_size
from victor_ai_bot.execution_capture.models import OpportunityEnvelope, SafeSizePoint
from victor_ai_bot.flashloan_capacity import (
    observe_flashloan_asset_capacity,
    provider_address_from_config,
    raw_capacity_to_usd,
)
from victor_ai_bot.flashloan_providers import (
    EXECUTABLE_FLASHLOAN_PROVIDERS,
    filter_executable_flashloan_providers,
    is_executable_flashloan_provider,
    normalize_flashloan_provider,
)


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


def test_flashloan_sizing_caps_fragile_large_trade():
    result = choose_flashloan_size(
        envelope=_env(),
        requested_size_mult=2.0,
        route_plan={'score': 0.9},
        flashloan_resilience={'reserve_distortion': 0.55, 'provider_priority': ['aave', 'balancer'], 'selected_provider': 'aave'},
        adversarial_state={'interference_probability': 0.45, 'stale_probability': 0.3, 'post_ordering_realized_edge': 6.0},
        treasury_state={'borrow_mult_target_cap': 3.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {'aggressivenessCap': 1.1, 'capitalCommitmentPct': 35.0}},
        drawdown_state={'drawdownPct': 2.0, 'hardStop': {'active': False}},
        kill_switch_state={'suppressions': {}},
    )
    assert result['allowed'] is False
    assert result['size_mult'] == 0.0
    assert result['borrow_mult'] == 0.0
    assert 'no_candidate_within_hard_caps' in result['reason_codes']


def test_flashloan_sizing_blocks_on_hard_stop():
    result = choose_flashloan_size(
        envelope=_env(),
        requested_size_mult=1.4,
        route_plan={'score': 0.9},
        flashloan_resilience={'reserve_distortion': 0.2, 'provider_priority': ['aave'], 'selected_provider': 'aave'},
        adversarial_state={'interference_probability': 0.1, 'stale_probability': 0.05, 'post_ordering_realized_edge': 8.0},
        treasury_state={'borrow_mult_target_cap': 3.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {'aggressivenessCap': 1.2, 'capitalCommitmentPct': 35.0}},
        drawdown_state={'drawdownPct': 9.0, 'hardStop': {'active': True}},
        kill_switch_state={'suppressions': {}},
    )
    assert result['allowed'] is False
    assert 'drawdown_hard_stop' in result['reason_codes']


def test_flashloan_sizing_caps_by_provider_and_pool_depth():
    result = choose_flashloan_size(
        envelope=_env(),
        requested_size_mult=3.0,
        route_plan={'score': 0.95},
        flashloan_resilience={'reserve_distortion': 0.15, 'provider_priority': ['uniswap_flash'], 'selected_provider': 'uniswap_flash', 'provider_scores': [{'provider': 'uniswap_flash', 'score': 0.8}], 'leg_states': [{'venue': 'univ3', 'distortion': 0.1, 'viable': True}, {'venue': 'curve', 'distortion': 0.12, 'viable': True}], 'route_viable': True},
        adversarial_state={'interference_probability': 0.1, 'stale_probability': 0.05, 'copy_risk': 0.05, 'post_ordering_realized_edge': 9.0},
        treasury_state={'borrow_mult_target_cap': 4.0, 'capital_engine': {'family_targets': {'flashloan_atomic': 0.5}}},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {'aggressivenessCap': 1.0, 'capitalCommitmentPct': 30.0}},
        drawdown_state={'drawdownPct': 1.0, 'hardStop': {'active': False}},
        kill_switch_state={'suppressions': {}},
    )
    assert result['size_mult'] <= result['provider_limit']
    assert result['size_mult'] <= result['pool_depth_cap'] + 1e-9


def test_flashloan_sizing_can_select_fallback_provider_for_better_limit():
    result = choose_flashloan_size(
        envelope=_env(),
        requested_size_mult=2.8,
        route_plan={'score': 0.95},
        flashloan_resilience={'reserve_distortion': 0.12, 'provider_priority': ['uniswap_flash', 'aave'], 'selected_provider': 'uniswap_flash', 'fallback_provider': 'aave', 'provider_scores': [{'provider': 'uniswap_flash', 'score': 0.72}, {'provider': 'aave', 'score': 0.84}], 'leg_states': [{'venue': 'univ3', 'distortion': 0.08, 'viable': True}, {'venue': 'curve', 'distortion': 0.10, 'viable': True}], 'route_viable': True},
        adversarial_state={'interference_probability': 0.08, 'stale_probability': 0.04, 'copy_risk': 0.04, 'post_ordering_realized_edge': 9.5},
        treasury_state={'borrow_mult_target_cap': 4.0, 'capital_engine': {'family_targets': {'flashloan_atomic': 0.45}}},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {'aggressivenessCap': 1.0, 'capitalCommitmentPct': 30.0}},
        drawdown_state={'drawdownPct': 1.0, 'hardStop': {'active': False}},
        kill_switch_state={'suppressions': {}},
    )
    assert result['selected_provider'] in {'balancer', 'aave'}
    assert result['provider_choice_reason']
    assert result['provider_candidates']


def test_flashloan_sizing_rejects_negative_net_ev_under_distortion():
    result = choose_flashloan_size(
        envelope=_env(),
        requested_size_mult=2.0,
        route_plan={'score': 0.55},
        flashloan_resilience={'reserve_distortion': 0.62, 'provider_priority': ['aave'], 'selected_provider': 'aave', 'provider_scores': [{'provider': 'aave', 'score': 0.65}], 'leg_states': [{'venue': 'univ3', 'distortion': 0.55, 'viable': True}, {'venue': 'curve', 'distortion': 0.60, 'viable': True}], 'route_viable': True},
        adversarial_state={'interference_probability': 0.58, 'stale_probability': 0.42, 'copy_risk': 0.35, 'post_ordering_realized_edge': 2.0},
        treasury_state={'borrow_mult_target_cap': 4.0, 'capital_engine': {'family_targets': {'flashloan_atomic': 0.35}}},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {'aggressivenessCap': 0.95, 'capitalCommitmentPct': 25.0}},
        drawdown_state={'drawdownPct': 4.0, 'hardStop': {'active': False}},
        kill_switch_state={'suppressions': {}},
    )
    assert result['allowed'] is False
    assert result['size_mult'] == 0.0
    assert 'no_candidate_within_hard_caps' in result['reason_codes']


def test_flashloan_sizing_resolves_decorated_route_family_to_capital_family_target():
    env = replace(
        _env(),
        route_family='flash_arb|univ3>curve|WETH>USDC',
        metadata={'strategy_family': 'flash_arb', 'meta': {'strategy_family': 'flash_arb'}},
    )
    result = choose_flashloan_size(
        envelope=env,
        requested_size_mult=2.2,
        route_plan={'score': 0.95},
        flashloan_resilience={'reserve_distortion': 0.12, 'provider_priority': ['aave'], 'selected_provider': 'aave'},
        adversarial_state={'interference_probability': 0.08, 'stale_probability': 0.05, 'copy_risk': 0.04, 'post_ordering_realized_edge': 9.0},
        treasury_state={'borrow_mult_target_cap': 4.0, 'capital_engine': {'family_targets': {'flashloan_atomic': 0.18}}},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {'aggressivenessCap': 1.0, 'capitalCommitmentPct': 30.0}},
        drawdown_state={'drawdownPct': 1.0, 'hardStop': {'active': False}},
        kill_switch_state={'suppressions': {}},
    )
    assert result['allowed'] is False
    assert result['size_mult'] == 0.0
    assert 'no_candidate_within_hard_caps' in result['reason_codes']
    assert result['family_target_known'] is True
    assert result['resolved_family_target_key'] == 'flashloan_atomic'
    assert result['family_target_pct'] == 0.18
    assert result['family_budget_cap'] < 1.0


def test_flashloan_sizing_fails_closed_when_capital_family_target_is_zero():
    env = replace(
        _env(),
        route_family='flash_arb|univ3>curve|WETH>USDC',
        metadata={'strategy_family': 'flash_arb', 'meta': {'strategy_family': 'flash_arb'}},
    )
    result = choose_flashloan_size(
        envelope=env,
        requested_size_mult=1.4,
        route_plan={'score': 0.92},
        flashloan_resilience={'reserve_distortion': 0.08, 'provider_priority': ['aave'], 'selected_provider': 'aave'},
        adversarial_state={'interference_probability': 0.06, 'stale_probability': 0.03, 'copy_risk': 0.02, 'post_ordering_realized_edge': 9.0},
        treasury_state={'borrow_mult_target_cap': 4.0, 'capital_engine': {'family_targets': {'flashloan_atomic': 0.0}}},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {'aggressivenessCap': 1.0, 'capitalCommitmentPct': 30.0}},
        drawdown_state={'drawdownPct': 0.5, 'hardStop': {'active': False}},
        kill_switch_state={'suppressions': {}},
    )
    assert result['allowed'] is False
    assert 'family_target_zero' in result['reason_codes']


def test_flashloan_provider_registry_is_fail_closed_and_deterministic():
    assert EXECUTABLE_FLASHLOAN_PROVIDERS == ('aave', 'balancer')
    assert normalize_flashloan_provider(' AAVE ') == 'aave'
    assert is_executable_flashloan_provider('balancer') is True
    assert is_executable_flashloan_provider('maker') is False
    assert is_executable_flashloan_provider('uniswap_flash') is False
    assert filter_executable_flashloan_providers(
        ['maker', 'aave', 'AAVE', 'uniswap_flash', 'balancer']
    ) == ['aave', 'balancer']


class _FakeRpc:
    def __init__(self, result='0x0'):
        self.result = result
        self.calls = []

    async def eth_call(self, to, data_hex, *, block='latest', from_addr=None):
        self.calls.append((to, data_hex, block, from_addr))
        return type('Result', (), {'ok': True, 'result': self.result, 'error': None})()


class _Chain:
    aave_v3_pool = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2'
    balancer_vault = '0xba12222222228d8ba445958a75a0704d566bf2c8'


class _Cfg:
    chain = _Chain()


@pytest.mark.asyncio
async def test_provider_asset_capacity_observes_raw_provider_balance():
    rpc = _FakeRpc('0x' + format(25 * 10**18, '064x'))
    result = await observe_flashloan_asset_capacity(
        rpc,
        provider=' AAVE ',
        asset='0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
        provider_address=_Chain.aave_v3_pool,
    )
    assert result['ok'] is True
    assert result['raw_available'] == 25 * 10**18
    assert result['capacity_usd'] is None
    assert result['source'] == 'erc20_balance_of_provider_contract'
    assert rpc.calls[0][1].startswith('0x70a08231')


@pytest.mark.asyncio
async def test_provider_asset_capacity_fails_closed_for_unsupported_provider():
    rpc = _FakeRpc()
    result = await observe_flashloan_asset_capacity(
        rpc,
        provider='maker',
        asset='0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
        provider_address=_Chain.aave_v3_pool,
    )
    assert result['ok'] is False
    assert result['raw_available'] is None
    assert result['capacity_usd'] is None
    assert result['reason_code'].startswith('unsupported_flashloan_provider:')
    assert rpc.calls == []


def test_provider_capacity_usd_requires_explicit_price():
    assert raw_capacity_to_usd(25 * 10**18, asset_price_usd=2500.0, asset_decimals=18) == pytest.approx(62_500.0)
    with pytest.raises(ValueError, match='asset_price_usd_invalid'):
        raw_capacity_to_usd(25 * 10**18, asset_price_usd=0.0, asset_decimals=18)


def test_provider_address_resolution_uses_canonical_config():
    assert provider_address_from_config(_Cfg(), 'aave') == _Chain.aave_v3_pool
    assert provider_address_from_config(_Cfg(), 'balancer') == _Chain.balancer_vault
    with pytest.raises(ValueError, match='unsupported_flashloan_provider:maker'):
        provider_address_from_config(_Cfg(), 'maker')

def test_flashloan_sizing_blocks_zero_wealth_goal_commitment():
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.05, "provider_priority": ["aave"], "selected_provider": "aave"},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 0.0}},
        drawdown_state={"drawdownPct": 0.5, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["reason_code"] == "wealth_goal_commitment_zero"


def test_flashloan_sizing_blocks_unavailable_wealth_goal_service():
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.05, "provider_priority": ["aave"], "selected_provider": "aave"},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "unavailable", "_wealth_goal_reason_code": "wealth_goal_state_failed"},
        drawdown_state={"drawdownPct": 0.5, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["reason_code"] == "wealth_goal_state_failed"



def test_flashloan_sizing_preserves_explicit_zero_treasury_cap():
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.05, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 0.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["treasury_borrow_cap"] == 0.0
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_never_raises_family_cap_to_minimum_candidate():
    env = replace(
        _env(), route_family="flash_arb|univ3>curve|WETH>USDC",
        metadata={"strategy_family": "flash_arb"},
    )
    result = choose_flashloan_size(
        envelope=env, requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0, "capital_engine": {"family_targets": {"flashloan_atomic": 0.10}}},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["family_budget_cap"] == pytest.approx(0.18)
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_never_raises_route_cap_to_minimum_candidate():
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.4, route_plan={"score": 0.0},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"], "leg_states": [{"viable": True, "distortion": 0.50}]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["route_viability_cap"] < 0.8
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_never_raises_distortion_cap_to_minimum_candidate():
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.80, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["distortion_cap"] < 0.8
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_never_raises_fragility_cap_to_minimum_candidate():
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 1.0, "stale_probability": 0.0, "copy_risk": 0.0, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["fragility_cap"] < 0.8
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_never_raises_wealth_cap_to_minimum_candidate():
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 1.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["hard_cap"] < 0.8
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_no_candidate_never_returns_positive_fallback_size():
    env = replace(_env(), safe_size_curve=[SafeSizePoint(0.8, 6.0, 0.5, 0.2, 0.1)])
    result = choose_flashloan_size(
        envelope=env, requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 0.4},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["candidates"] == []


@pytest.mark.parametrize("requested_size", [0.0, -0.1, float("nan"), float("inf")])
def test_flashloan_sizing_rejects_invalid_requested_size_without_defaulting_to_one(requested_size):
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=requested_size, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert "requested_size_invalid" in result["reason_codes"]


def test_flashloan_sizing_empty_safe_curve_has_no_synthetic_positive_candidate():
    env = replace(_env(), safe_size_curve=[])
    result = choose_flashloan_size(
        envelope=env, requested_size_mult=1.0, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["pool_depth_cap"] == 0.0
    assert result["candidates"] == []
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_pool_depth_cap_uses_actual_sub_tenth_curve_multiplier():
    env = replace(
        _env(),
        safe_size_curve=[
            SafeSizePoint(0.05, 5.0, 0.1, 0.05, 0.02),
            SafeSizePoint(0.08, 1.0, 0.1, 0.05, 0.02),
        ],
    )
    result = choose_flashloan_size(
        envelope=env, requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["pool_depth_cap"] == pytest.approx(0.08)
    assert result["size_mult"] <= result["pool_depth_cap"]


def test_flashloan_sizing_missing_wealth_goal_state_fails_closed():
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.0, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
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
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.0, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": goal_state},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["reason_code"] == "wealth_goal_state_invalid"


def test_flashloan_sizing_preserves_zero_wealth_goal_commitment_reason():
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.0, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={
            "_wealth_goal_status": "available",
            "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 0.0},
        },
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["reason_code"] == "wealth_goal_commitment_zero"



def test_flashloan_sizing_never_raises_provider_cap_to_minimum_candidate(monkeypatch):
    monkeypatch.setitem(flashloan_sizing_module._PROVIDER_LIMITS, "aave", 0.4)
    result = choose_flashloan_size(
        envelope=_env(), requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["allowed"] is False
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["provider_limit"] == pytest.approx(0.4)
    assert "no_candidate_within_hard_caps" in result["reason_codes"]


def test_flashloan_sizing_keeps_pool_depth_as_a_strict_ceiling():
    env = replace(
        _env(),
        safe_size_curve=[
            SafeSizePoint(0.8, 6.0, 0.5, 0.2, 0.1),
            SafeSizePoint(0.2, 0.05, 0.5, 0.2, 0.1),
        ],
    )
    result = choose_flashloan_size(
        envelope=env, requested_size_mult=1.4, route_plan={"score": 0.95},
        flashloan_resilience={"reserve_distortion": 0.02, "provider_priority": ["aave"]},
        adversarial_state={"interference_probability": 0.02, "stale_probability": 0.02, "post_ordering_realized_edge": 10.0},
        treasury_state={"borrow_mult_target_cap": 4.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}},
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )
    assert result["pool_depth_cap"] == pytest.approx(0.2)
    assert result["size_mult"] <= result["pool_depth_cap"]
    assert result["allowed"] is False



def test_flashloan_sizing_exposes_effective_notional_under_every_strict_cap():
    result = choose_flashloan_size(
        envelope=_env(),
        requested_size_mult=1.0,
        route_plan={"score": 0.95},
        flashloan_resilience={
            "reserve_distortion": 0.02,
            "provider_priority": ["aave"],
            "selected_provider": "aave",
        },
        adversarial_state={
            "interference_probability": 0.02,
            "stale_probability": 0.02,
            "post_ordering_realized_edge": 10.0,
        },
        treasury_state={"borrow_mult_target_cap": 3.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}
        },
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )

    expected = result["size_mult"] * result["borrow_mult"]
    assert result["effective_notional_mult"] == pytest.approx(expected)
    caps = [
        result["hard_cap"],
        result["provider_limit"],
        result["treasury_borrow_cap"],
        result["wealth_borrow_cap"],
        result["risk_borrow_cap"],
        result["family_budget_cap"],
        result["pool_depth_cap"],
        result["route_viability_cap"],
        result["distortion_cap"],
        result["fragility_cap"],
    ]
    if result["allowed"]:
        assert expected <= min(caps) + 1e-6



def test_flashloan_sizing_blocks_unregistered_provider_without_fallback():
    result = choose_flashloan_size(
        envelope=_env(),
        requested_size_mult=1.0,
        route_plan={"score": 0.95},
        flashloan_resilience={
            "reserve_distortion": 0.02,
            "provider_priority": ["uniswap_flash"],
            "selected_provider": "uniswap_flash",
        },
        adversarial_state={
            "interference_probability": 0.02,
            "stale_probability": 0.02,
            "post_ordering_realized_edge": 10.0,
        },
        treasury_state={"borrow_mult_target_cap": 3.0},
        wealth_goal_state={"_wealth_goal_status": "available", "state": {"aggressivenessCap": 1.0, "capitalCommitmentPct": 30.0}
        },
        drawdown_state={"drawdownPct": 0.0, "hardStop": {"active": False}},
        kill_switch_state={"suppressions": {}},
    )

    assert result["allowed"] is False
    assert result["reason_code"] == "flashloan_provider_unavailable"
    assert result["selected_provider"] == ""
    assert result["size_mult"] == 0.0
    assert result["borrow_mult"] == 0.0
    assert result["effective_notional_mult"] == 0.0
