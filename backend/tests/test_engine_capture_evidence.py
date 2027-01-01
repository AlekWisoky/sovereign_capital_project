import time
from types import SimpleNamespace

from victor_ai_bot.runtime_services.engine_service import EngineService


def _simulation_evidence():
    return {
        "simulation_id": "sim-1",
        "deterministic": True,
        "fork_block": 100,
        "pre_state_root": "0xpre",
        "post_state_root": "0xpost",
        "scenario_digest": "sha256:scenario-1",
        "scenario_results": [
            {
                "gas_multiplier": 1.0,
                "liquidity_multiplier": 1.0,
                "oracle_multiplier": 1.0,
                "conflict_checked": True,
                "reverted": False,
            },
            {
                "gas_multiplier": 1.25,
                "liquidity_multiplier": 0.90,
                "oracle_multiplier": 0.99,
                "conflict_checked": True,
                "reverted": False,
            },
        ],
        "reverted": False,
        "economics": {
            "simulation_id": "sim-1",
            "scenario_digest": "sha256:scenario-1",
            "expected_realized_profit_usd": 17.5,
            "gross_asset_delta_usd": 20.0,
            "gas_cost_usd": 2.0,
            "borrow_cost_usd": 0.5,
        },
    }


def _capture_evidence():
    now_ms = int(time.time() * 1000)
    return {
        "evidence_id": "capture-evidence-1",
        "source": "canonical_quote_and_simulation",
        "status": "verified",
        "quote_id": "quote-1",
        "quoted_at_ms": now_ms - 1000,
        "expires_at_ms": now_ms + 4000,
        "max_age_ms": 5000,
        "chain_id": 1,
        "route_id": "route-1",
        "capital_required_usd": 100.0,
        "executable_depth_usd": 150.0,
        "gross_profit_usd_micro": 20_000_000,
        "expected_net_profit_usd_micro": 17_500_000,
        "gas_cost_usd_micro": 2_000_000,
        "borrow_cost_usd_micro": 500_000,
        "other_costs_usd_micro": 0,
        "p_success": 0.95,
        "freshness_score": 0.99,
        "liquidity_fragility": 0.10,
        "slippage_sensitivity": 0.10,
        "venue_reliability_score": 0.90,
        "private_send_preference": True,
        "exec_ready": True,
        "route_legs": [
            {
                "venue": "uniswap-v3",
                "dex": "uniswap-v3",
                "token_in": "0x1111111111111111111111111111111111111111",
                "token_out": "0x2222222222222222222222222222222222222222",
                "amount_in": 100,
                "min_out": 99,
                "data": "0x1234",
            }
        ],
        "quote_economic_size_curve": [
            {"size_mult": 0.5, "after_cost_profit_usd": 8.0},
            {"size_mult": 1.0, "after_cost_profit_usd": 17.5},
        ],
        "simulation_id": "sim-1",
        "simulation_evidence": _simulation_evidence(),
    }


def _engine_opportunity(evidence=True):
    metadata = {"route_id": "route-1"}
    if evidence is not None:
        metadata["execution_capture_evidence"] = (
            _capture_evidence() if evidence is True else evidence
        )
    return SimpleNamespace(
        opportunity_id="opp-1",
        route_family="flash_arb",
        strategy_family="flash_arb",
        metadata=metadata,
    )


def test_capture_adapter_uses_only_reconciled_quote_and_simulation_evidence():
    service = EngineService.__new__(EngineService)
    capture_input, reason = service._evidence_backed_capture_opp(
        _engine_opportunity(), chain_id=1
    )

    assert reason == "capture_evidence_verified"
    assert capture_input is not None
    assert capture_input.route_id == "route-1"
    assert capture_input.expected_profit_usd == 20.0
    assert capture_input.capital_required_usd == 100.0
    assert capture_input.meta["unit_econ"] == {
        "expected_profit_usd_micro": "20000000",
        "gas_cost_usd_micro": "2000000",
        "borrow_cost_usd_micro": "500000",
    }
    assert capture_input.meta["quote_id"] == "quote-1"
    assert capture_input.meta["capture_evidence_id"] == "capture-evidence-1"
    assert capture_input.route.legs[0].token_in.startswith("0x")
    assert capture_input.meta["safety"]["exec_ready"] is True


def test_capture_adapter_rejects_missing_or_expired_quote_evidence():
    service = EngineService.__new__(EngineService)
    missing, missing_reason = service._evidence_backed_capture_opp(
        _engine_opportunity(None), chain_id=1
    )
    assert missing is None
    assert missing_reason == "capture_evidence_missing"

    expired_evidence = _capture_evidence()
    expired_evidence["expires_at_ms"] = int(time.time() * 1000) - 1
    expired, expired_reason = service._evidence_backed_capture_opp(
        _engine_opportunity(expired_evidence), chain_id=1
    )
    assert expired is None
    assert expired_reason == "capture_quote_stale_or_invalid"


def test_capture_adapter_rejects_placeholder_tokens_and_unmodeled_costs():
    service = EngineService.__new__(EngineService)
    placeholder = _capture_evidence()
    placeholder["route_legs"][0]["token_in"] = "USD"
    result, reason = service._evidence_backed_capture_opp(
        _engine_opportunity(placeholder), chain_id=1
    )
    assert result is None
    assert reason == "capture_route_leg_unverified"

    other_costs = _capture_evidence()
    other_costs["other_costs_usd_micro"] = 100
    other_costs["expected_net_profit_usd_micro"] = 17_400_000
    result, reason = service._evidence_backed_capture_opp(
        _engine_opportunity(other_costs), chain_id=1
    )
    assert result is None
    assert reason == "capture_unit_economics_invalid"


def test_capture_adapter_rejects_simulation_profit_or_cost_mismatch():
    service = EngineService.__new__(EngineService)
    profit_mismatch = _capture_evidence()
    profit_mismatch["expected_net_profit_usd_micro"] = 18_000_000
    result, reason = service._evidence_backed_capture_opp(
        _engine_opportunity(profit_mismatch), chain_id=1
    )
    assert result is None
    assert reason == "capture_unit_economics_invalid"

    cost_mismatch = _capture_evidence()
    cost_mismatch["gross_profit_usd_micro"] = 19_900_000
    cost_mismatch["gas_cost_usd_micro"] = 2_100_000
    cost_mismatch["expected_net_profit_usd_micro"] = 17_300_000
    cost_mismatch["simulation_evidence"]["economics"]["gross_asset_delta_usd"] = 19.9
    cost_mismatch["simulation_evidence"]["economics"]["borrow_cost_usd"] = 0.6
    cost_mismatch["simulation_evidence"]["economics"]["expected_realized_profit_usd"] = 17.3
    result, reason = service._evidence_backed_capture_opp(
        _engine_opportunity(cost_mismatch), chain_id=1
    )
    assert result is None
    assert reason == "capture_gas_not_reconciled_to_simulation"


def test_flash_arb_adapter_does_not_promote_research_only_engine_candidates():
    service = EngineService.__new__(EngineService)
    service._last = {"items": [
        {
            "opportunity": {
                "engine_type": "mev_search",
                "metadata": {"economics_status": "simulation_backed"},
            },
            "admission": {"allowed": True},
            "capture": None,
            "capture_status": "research_only",
        }
    ]}
    assert service.flash_arb_opportunities() == []
