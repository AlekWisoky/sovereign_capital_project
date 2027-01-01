from types import SimpleNamespace

from victor_ai_bot.omar.config import OmarConfig
from victor_ai_bot.omar.runtime import OmarRuntime
from victor_ai_bot.runtime_services import runtime_decision_facade as decision_module
from victor_ai_bot.runtime_services.runtime_decision_facade import RuntimeDecisionFacade


def test_decision_boundary_carries_capital_authority_into_omar(monkeypatch, tmp_path):
    monkeypatch.setattr(
        decision_module,
        "build_features",
        lambda opp: SimpleNamespace(margin_ratio=0.001, gas_ratio=0.0003, legs=2),
    )
    monkeypatch.setattr(decision_module, "opportunity_route_ready", lambda opp: (True, "", []))
    monkeypatch.setattr(
        decision_module,
        "inspect_profit_after_costs_truth",
        lambda opp: SimpleNamespace(verified=True, positive=True),
    )
    omar = OmarRuntime(OmarConfig(enabled=True, real_learning_enabled=True, real_learning_min_observations=1), chain_name="ethereum")
    omar.learning_path = str(tmp_path / "omar.json")
    omar._real_learner.path = omar.learning_path
    omar.recommend = lambda context: SimpleNamespace(
        action="EXECUTE",
        state_key="ethereum|flash_arb|normal",
        confidence=0.9,
        trained=True,
        observations=1,
        reason="test_trained_policy",
        veto=False,
        size_mult=1.0,
        gas_mode="standard",
        to_dict=lambda: {"action": "EXECUTE", "size_mult": 1.0},
    )

    runtime = object.__new__(RuntimeDecisionFacade)
    runtime.cfg = SimpleNamespace(chain=SimpleNamespace(name="ethereum"))
    runtime._omar = omar
    runtime._wealth_goal_service = None
    runtime._market_regime = {"volatility": 0.1}
    opp = SimpleNamespace(id="opp-context", route_id="route-context", meta={"brain": {"p_success": 0.9, "ev_wei": 100}})
    decision = SimpleNamespace(metadata={})

    runtime.capital_engine_state = lambda: {"capital_engine": {"status": "authorized", "freshness_class": "fresh", "available_bankroll_wei": 1000, "deployable_bankroll_wei": 800}}
    chosen, selected = runtime._apply_omar_to_candidate(opp, decision, current_block=123)

    assert chosen is opp
    assert selected is decision
    assert opp.meta["brain"]["canonical_decision_id"]
    assert not opp.meta["brain"]["canonical_decision_id"].startswith("omar-")
    pending = omar._pending_decisions[opp.meta["brain"]["canonical_decision_id"]]
    context = pending["context"]
    assert context["capital_authority_source"] == "capital_engine_state"
    assert context["capital_authority_status"] == "authorized"
    assert context["capital_authority_freshness"] == "fresh"

def test_omar_context_preserves_unavailable_wealth_goal_status():
    monkeypatch_runtime = object.__new__(RuntimeDecisionFacade)
    monkeypatch_runtime._wealth_goal_service = None
    context = monkeypatch_runtime._wealth_goal_learning_context()
    assert context["_wealth_goal_status"] == "unavailable"
    assert context["_wealth_goal_reason_code"] == "wealth_goal_service_unavailable"

def test_omar_cannot_resurrect_zero_sizing_multiplier(monkeypatch, tmp_path):
    monkeypatch.setattr(
        decision_module, "build_features",
        lambda opp: SimpleNamespace(margin_ratio=0.001, gas_ratio=0.0003, legs=2),
    )
    monkeypatch.setattr(decision_module, "opportunity_route_ready", lambda opp: (True, "", []))
    monkeypatch.setattr(
        decision_module, "inspect_profit_after_costs_truth",
        lambda opp: SimpleNamespace(verified=True, positive=True),
    )
    rec = SimpleNamespace(
        action="EXECUTE", size_mult=1.0, gas_mode="standard", veto=False,
        state_key="s", confidence=0.9, trained=True, observations=10, reason="recommend",
        to_dict=lambda: {"action": "EXECUTE", "size_mult": 1.0},
    )
    runtime = object.__new__(RuntimeDecisionFacade)
    runtime.cfg = SimpleNamespace(chain=SimpleNamespace(name="ethereum"))
    runtime._omar = SimpleNamespace(enabled=True, recommend=lambda context: rec)
    runtime._wealth_goal_service = None
    runtime._market_regime = {"volatility": 0.1}
    runtime.capital_engine_state = lambda: {"capital_engine": {"status": "authorized"}}
    opp = SimpleNamespace(id="opp-zero", route_id="route-zero", meta={"brain": {"p_success": 0.9, "ev_wei": 100}})
    decision = SimpleNamespace(metadata={}, size_mult=0.0, borrow_mult=0.0, p_success=0.9, ev_wei=100)

    chosen, selected = runtime._apply_omar_to_candidate(opp, decision, current_block=124)

    assert chosen is opp
    assert selected is decision
    assert decision.size_mult == 0.0
    assert decision.borrow_mult == 0.0
    assert opp.meta["brain"]["size_mult_omar"] == 0.0
