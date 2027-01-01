from types import SimpleNamespace

from victor_ai_bot.decision_identity import attach_execution_identity, create_execution_identity, ensure_decision_identity
from victor_ai_bot.omar.config import OmarConfig
from victor_ai_bot.omar.learning_integrity import validate_learning_transition
from victor_ai_bot.omar.lifecycle_bridge import _observe_settled_outcome
from victor_ai_bot.omar.real_learning import OmarRealLearner
from victor_ai_bot.omar.runtime import OmarRuntime
from victor_ai_bot.runtime_services.canonical_capital_write_service import CanonicalCapitalWriteService
from victor_ai_bot.runtime_services.canonical_settlement_interface import canonical_settled_outcome
from victor_ai_bot.persistence.db import PersistenceDB
from victor_ai_bot.persistence.repositories.ledger_repository import LedgerRepository


def _pending(decision_id="decision-1", correlation_id="corr-1", expected=100.0):
    return {
        "canonical_decision_id": decision_id,
        "correlation_id": correlation_id,
        "opportunity_id": "opp-1",
        "route_id": "route-1",
        "action": "EXECUTE",
        "state_key": "state-1",
        "expected_net_usd": expected,
        "context": {
            "capital_authority_source": "capital_engine_state",
            "capital_authority_status": "authorized",
            "capital_authority_freshness": "fresh",
            "strategy_family": "flash_arb",
        },
        "canonical_lineage": {
            "decision_id": decision_id,
            "correlation_id": correlation_id,
            "execution_id": "execution-1",
            "outcome_id": "outcome-1",
            "sizing_id": "sizing-1",
            "opportunity_id": "opp-1",
            "route_id": "route-1",
            "action": "EXECUTE",
        },
    }


def _settlement(decision_id="decision-1", correlation_id="corr-1", expected=100.0, realized=70.0, verified=True):
    return {
        "status": "settled",
        "source": "phase2_canonical_outcome_ledger",
        "decision_id": decision_id,
        "correlation_id": correlation_id,
        "execution_id": "execution-1",
        "outcome_id": "outcome-1",
        "sizing_id": "sizing-1",
        "opportunity_id": "opp-1",
        "route_id": "route-1",
        "action": "EXECUTE",
        "ok": True,
        "realized_net_usd": realized,
        "expected_net_usd": expected,
        "expectation_error": realized - expected,
        "strategy_family": "flash_arb",
        "principal_usd": 1000.0,
        "principal_asset_token": "0xprincipal",
        "principal_quote_id": "quote-1",
        "amount_in_wei": 100,
        "gas_cost_usd": 0.2,
        "slippage_bps": 3.0,
        "latency_ms": 80,
        "truth_verified": verified,
        "settlement_verified": verified,
        "tx_hash": "0xtx-1",
    }


def _runtime(tmp_path, min_observations=1):
    omar = OmarRuntime(OmarConfig(enabled=True, real_learning_enabled=True, real_learning_min_observations=min_observations), chain_name="ethereum")
    omar.learning_path = str(tmp_path / "omar.json")
    omar._real_learner.path = omar.learning_path
    return omar


def test_canonical_decision_to_settlement_to_learning_closed_loop(tmp_path):
    opp = SimpleNamespace(id="opp-1", route_id="route-1", meta={})
    decision = SimpleNamespace(metadata={})
    identity = ensure_decision_identity(
        opp, decision, chain_name="ethereum", current_block=100,
        operator_intent={"aggression_mode": "balanced", "risk_multiplier": 0.7, "goal": {"target_amount": "10000", "timeframe_days": 30, "goal_revision": 1}, "ai_recommendation": {"action": "hold", "confidence": 0.8}, "authority": "operator_intent_only"},
        intent_fingerprint="intent-fp-1",
    )
    assert identity.decision_id == opp.meta["brain"]["canonical_decision_id"]
    assert identity.correlation_id == opp.meta["brain"]["correlation_id"]
    assert not identity.decision_id.startswith("omar-")

    omar = _runtime(tmp_path)
    pending = _pending(identity.decision_id, identity.correlation_id, expected=4.0)
    pending["canonical_lineage"]["execution_id"] = "execution-1"
    omar._pending_decisions[identity.decision_id] = pending
    runtime = SimpleNamespace(_omar=omar)
    result = _observe_settled_outcome(runtime, pending=pending, outcome=_settlement(identity.decision_id, identity.correlation_id, expected=4.0, realized=7.0))
    assert result["ok"] is True
    assert result["expected_net_usd"] == 4.0
    assert result["realized_net_usd"] == 7.0
    assert result["expectation_error"] == 3.0
    assert omar._real_learner.total_observations == 1


def test_learning_rejects_missing_physical_attribution(tmp_path):
    omar = _runtime(tmp_path)
    decision_id = "decision-2"
    pending = _pending(decision_id, "corr-2", expected=1.0)
    pending["opportunity_id"] = "opp-2"; pending["route_id"] = "route-2"; pending["canonical_lineage"].update({"opportunity_id": "opp-2", "route_id": "route-2"})
    omar._pending_decisions[decision_id] = pending
    result = omar.observe_outcome(decision_id=decision_id, ok=True, realized_net_usd=100.0, expected_net_usd=1.0, amount_in_wei=100, route_id="route-2", tx_hash="0xbad", outcome_truth_verified=True, metadata={"source": "phase2_canonical_outcome_ledger", "canonical_lineage": {"decision_id": decision_id, "correlation_id": "corr-2"}, "settlement": {"status": "settled", "source": "phase2_canonical_outcome_ledger", "decision_id": decision_id, "correlation_id": "corr-2", "opportunity_id": "opp-2", "route_id": "route-2", "action": "EXECUTE", "truth_verified": True}})
    assert result["learned"] is False
    assert result["reason"] == "missing_execution_id"
    assert omar._real_learner.total_observations == 0


def test_new_state_after_global_warmup_uses_baseline(tmp_path):
    learner = OmarRealLearner(path=str(tmp_path / "learner.json"), min_observations=20)
    learner.total_observations = 20
    key = "new-state"
    learner._ensure(key); learner.q[key]["WAIT"] = 100.0
    rec = learner.recommend({"capital_authority_status": "authorized", "capital_authority_freshness": "fresh"})
    assert rec.action == "OBSERVE"
    assert rec.trained is False
    assert rec.observations == 0


def test_state_local_threshold_controls_learned_eligibility(tmp_path):
    learner = OmarRealLearner(path=str(tmp_path / "learner.json"), min_observations=20)
    context = {"capital_authority_status": "authorized", "capital_authority_freshness": "fresh"}
    key = learner.state_key(context); learner._ensure(key); learner.q[key]["WAIT"] = 100.0
    learner.n[key] = 19; learner.total_observations = 100
    learner._action_n[key]["WAIT"] = 19
    assert learner.recommend(context).action == "OBSERVE"
    learner.n[key] = 20
    learner._action_n[key]["WAIT"] = 20
    assert learner.recommend(context).action == "WAIT"
    assert learner.recommend(context).trained is True


def test_expectation_error_learned_only_after_verified_settlement(tmp_path):
    omar = _runtime(tmp_path, min_observations=1)
    decision_id = "decision-3"
    pending = _pending(decision_id, "corr-3", expected=100.0)
    omar._pending_decisions[decision_id] = pending
    unverified = _settlement(decision_id, "corr-3", expected=100.0, realized=70.0, verified=False)
    first = omar.observe_outcome(decision_id=decision_id, ok=True, realized_net_usd=70.0, expected_net_usd=100.0, amount_in_wei=100, route_id="route-1", tx_hash="0xtx-1", metadata={"settlement": unverified, "canonical_lineage": {"decision_id": decision_id, "correlation_id": "corr-3"}, "source": "phase2_canonical_outcome_ledger"})
    assert first["learned"] is False
    assert omar._real_learner.total_observations == 0
    verified = _settlement(decision_id, "corr-3", expected=100.0, realized=70.0, verified=True)
    second = omar.observe_outcome(decision_id=decision_id, ok=True, realized_net_usd=70.0, expected_net_usd=100.0, amount_in_wei=100, route_id="route-1", tx_hash="0xtx-1", metadata={"settlement": verified, "canonical_lineage": {"decision_id": decision_id, "correlation_id": "corr-3"}, "source": "phase2_canonical_outcome_ledger"})
    assert second["learned"] is True
    assert second["expectation_error"] == -30.0
    assert omar._real_learner.total_observations == 1


def test_invalid_or_missing_economics_fail_closed(tmp_path):
    cases = [(None, 70.0), (100.0, None), (float("nan"), 70.0), (100.0, float("inf"))]
    for index, (expected, realized) in enumerate(cases):
        omar = _runtime(tmp_path / str(index), min_observations=1)
        decision_id = f"decision-invalid-{index}"
        omar._pending_decisions[decision_id] = _pending(decision_id, f"corr-invalid-{index}", expected=expected)
        settlement = _settlement(decision_id, f"corr-invalid-{index}", expected=100.0, realized=70.0)
        if expected is None:
            settlement.pop("expected_net_usd", None)
            settlement.pop("expectation_error", None)
        elif realized is None:
            settlement.pop("realized_net_usd", None)
            settlement.pop("expectation_error", None)
        else:
            settlement["expected_net_usd"] = expected
            settlement["realized_net_usd"] = realized
            settlement["expectation_error"] = realized - expected
        result = omar.observe_outcome(decision_id=decision_id, ok=True, realized_net_usd=realized, expected_net_usd=expected, amount_in_wei=100, route_id="route-1", tx_hash="0xtx", metadata={"settlement": settlement, "canonical_lineage": {"decision_id": decision_id, "correlation_id": f"corr-invalid-{index}"}, "source": "phase2_canonical_outcome_ledger"})
        assert result["learned"] is False
        assert omar._real_learner.total_observations == 0


def test_canonical_decision_id_is_the_only_learning_identity(tmp_path):
    omar = _runtime(tmp_path, min_observations=1)
    decision_id = "canonical-decision-5"
    pending = _pending(decision_id, "corr-5", expected=100.0)
    omar.observe_decision(decision_id=decision_id, opportunity_id="opp-1", route_id="route-1", action="EXECUTE", state_key="state-1", context=pending["context"], metadata={"canonical_lineage": {"decision_id": decision_id, "correlation_id": "corr-5"}, "expected_net_usd": 100.0})
    assert list(omar._pending_decisions) == [decision_id]
    result = omar.observe_outcome(decision_id=decision_id, ok=True, realized_net_usd=70.0, expected_net_usd=100.0, amount_in_wei=100, route_id="route-1", tx_hash="0xtx-5", metadata={"settlement": _settlement(decision_id, "corr-5", 100.0, 70.0), "canonical_lineage": {"decision_id": decision_id, "correlation_id": "corr-5"}, "source": "phase2_canonical_outcome_ledger"})
    assert result["decision_id"] == decision_id
    assert omar.last_outcome["decision_id"] == decision_id
    assert decision_id not in omar._pending_decisions
    duplicate = omar.observe_outcome(decision_id=decision_id, ok=True, realized_net_usd=70.0, expected_net_usd=100.0, amount_in_wei=100, route_id="route-1", tx_hash="0xtx-5", metadata={"settlement": _settlement(decision_id, "corr-5", 100.0, 70.0), "canonical_lineage": {"decision_id": decision_id, "correlation_id": "corr-5"}, "source": "phase2_canonical_outcome_ledger"})
    assert duplicate["learned"] is False
    assert omar._real_learner.total_observations == 1


def test_learning_integrity_rejects_authority_and_lineage_mutations():
    pending = _pending("decision-negative", "corr-negative", expected=12.0)
    settled = _settlement("decision-negative", "corr-negative", expected=12.0, realized=15.0)

    cases = [
        ("noncanonical_learning_source", {"source": "receipt"}),
        ("settlement_unverified", {"settlement_verified": False, "truth_verified": False}),
        ("correlation_lineage_mismatch", {"correlation_id": "corr-other"}),
        ("action_attribution_mismatch", {"action": "WAIT"}),
        ("expected_net_attribution_mismatch", {"expected_net_usd": 99.0}),
        ("expectation_error_mismatch", {"expectation_error": 999.0}),
        ("capital_authority_not_canonical", {"pending_context": {"capital_authority_source": "ui_balance"}}),
        ("capital_authority_unavailable", {"pending_context": {"capital_authority_status": "unavailable"}}),
        ("capital_authority_freshness_unknown", {"pending_context": {"capital_authority_freshness": "unknown"}}),
    ]

    for expected_reason, mutation in cases:
        pending_case = dict(pending)
        pending_case["context"] = dict(pending["context"])
        outcome_case = dict(settled)
        for key, value in mutation.items():
            if key == "pending_context":
                pending_case["context"].update(value)
            else:
                outcome_case[key] = value
        result = validate_learning_transition(pending_case, outcome_case, decision_id="decision-negative")
        assert result.allowed is False
        assert result.reason == expected_reason


def test_learning_integrity_rejects_each_required_physical_identity():
    pending = _pending("decision-identities", "corr-identities", expected=5.0)
    settled = _settlement("decision-identities", "corr-identities", expected=5.0, realized=6.0)
    for field in ("execution_id", "outcome_id", "sizing_id", "opportunity_id", "route_id"):
        outcome = dict(settled)
        outcome[field] = ""
        result = validate_learning_transition(pending, outcome, decision_id="decision-identities")
        assert result.allowed is False
        assert result.reason == f"missing_{field}"


def test_learning_integrity_rejects_unsettled_outcome_before_economic_processing():
    pending = _pending("decision-pending", "corr-pending", expected=8.0)
    outcome = _settlement("decision-pending", "corr-pending", expected=8.0, realized=9.0)
    outcome["status"] = "pending"
    outcome["realized_net_usd"] = None
    result = validate_learning_transition(pending, outcome, decision_id="decision-pending")
    assert result.allowed is False
    assert result.reason == "outcome_not_canonically_settled"


def test_execution_identity_is_first_class_and_preserves_sizing():
    decision = SimpleNamespace(metadata={"canonical_decision_id": "decision-b3", "correlation_id": "corr-b3", "sizing_id": "sizing-b3"})
    opp = SimpleNamespace(id="opp-b3", route_id="route-b3", meta={"brain": {"canonical_decision_id": "decision-b3", "correlation_id": "corr-b3", "sizing_id": "sizing-b3"}, "canonical_lineage": {"decision_id": "decision-b3", "correlation_id": "corr-b3", "sizing_id": "sizing-b3"}})
    identity = create_execution_identity(decision, opp)
    result = SimpleNamespace(plan={})
    attach_execution_identity(identity, decision=decision, opp=opp, result=result)
    assert identity.execution_id.startswith("execution_")
    assert decision.metadata["execution_id"] == identity.execution_id
    assert opp.meta["canonical_lineage"]["execution_id"] == identity.execution_id
    assert opp.meta["canonical_lineage"]["sizing_id"] == "sizing-b3"
    assert opp.meta["pending_context"]["execution_lineage"]["execution_id"] == identity.execution_id
    assert result.plan["execution_lineage"]["sizing_id"] == "sizing-b3"


def test_canonical_settlement_writer_and_reader_preserve_complete_lineage():
    runtime = SimpleNamespace(_canonical_settlement_lineage={"decision_id": "decision-b3", "correlation_id": "corr-b3", "sizing_id": "sizing-b3", "execution_id": "execution-b3", "opportunity_id": "opp-b3", "route_id": "route-b3", "action": "EXECUTE", "expected_net_usd": 12.5, "capital_demand": {"authorized_usd_micro": 900000}, "capital_authority": {"authority_id": "prime-b3", "status": "authorized"}, "internal_prime_authority": {"authority_id": "prime-b3", "available": True}, "prime_economics": {"borrow_cost_usd": 0.4}, "latency_ms": 81, "slippage_bps": 2.5})
    payload = CanonicalCapitalWriteService()._annotate_settlement_payload(runtime, {"metadata": {"gas_cost_usd": 0.2}}, receipt_id="0xreceipt-b3", status=1, amount_in=500, submit_to_receipt_ms=81, route_id="route-b3", gas_cost_wei=123, realized_after_usd=13.1, net_realized_usd=12.5, borrowing={"provider": "prime"}, outcome_truth_verified=True)
    metadata = payload["metadata"]
    lineage = metadata["canonical_lineage"]
    assert lineage["decision_id"] == "decision-b3"
    assert lineage["correlation_id"] == "corr-b3"
    assert lineage["sizing_id"] == "sizing-b3"
    assert lineage["execution_id"] == "execution-b3"
    assert lineage["receipt_id"] == "0xreceipt-b3"
    assert lineage["opportunity_id"] == "opp-b3"
    assert lineage["route_id"] == "route-b3"
    assert lineage["action"] == "EXECUTE"
    assert lineage["outcome_id"].startswith("outcome_")
    assert metadata["capital_demand"]["authorized_usd_micro"] == 900000
    assert metadata["internal_prime_authority"]["authority_id"] == "prime-b3"
    assert metadata["settlement_verified"] is True
    assert metadata["strategy_family"] == "flash_arb"
    assert lineage["strategy_family"] == "flash_arb"

    class LedgerRepo:
        def all_transactions(self, *, chain):
            return [{"tx_type": "receipt_settlement", "transaction_id": "ledger-b3", "receipt_id": "0xreceipt-b3", "ts_ms": 1234, "metadata": {"canonical_decision_id": "decision-b3", "correlation_id": "corr-b3", "sizing_id": "sizing-b3", "execution_id": "execution-b3", "receipt_id": "0xreceipt-b3", "outcome_id": "outcome-b3", "opportunity_id": "opp-b3", "route_id": "route-b3", "action": "EXECUTE", "expected_net_usd": 12.5, "realized_net_usd": 12.5, "gas_cost_usd": 0.2, "slippage_bps": 2.5, "latency_ms": 81, "settlement_verified": True, "truth_verified": True, "capital_demand": {"authorized_usd_micro": 900000}}}]

    ledger_runtime = SimpleNamespace(cfg=SimpleNamespace(chain=SimpleNamespace(name="ethereum")), _ledger_repo=LedgerRepo())
    outcome = canonical_settled_outcome(ledger_runtime, tx_hash="0xreceipt-b3", decision_id="decision-b3", correlation_id="corr-b3", opportunity_id="opp-b3", execution_id="execution-b3")
    assert outcome is not None
    assert outcome["canonical_lineage"]["execution_id"] == "execution-b3"
    assert outcome["canonical_lineage"]["sizing_id"] == "sizing-b3"
    assert outcome["canonical_lineage"]["outcome_id"] == "outcome-b3"
    assert canonical_settled_outcome(ledger_runtime, tx_hash="0xreceipt-b3", decision_id="decision-b3", correlation_id="corr-b3", opportunity_id="opp-b3", execution_id="execution-replacement") is None


def test_settled_learning_record_preserves_operator_goal_ai_and_capital_context():
    captured = {}

    class _Omar:
        enabled = True

        def observe_outcome(self, **kwargs):
            captured.update(kwargs)
            return {"ok": True, "learned": True}

    pending = _pending("decision-context", "corr-context", expected=10.0)
    pending["context"].update({
        "operator_intent": {
            "aggression_mode": "balanced",
            "goal": {"target_amount": "10000", "timeframe_days": 30},
        },
        "drawdown_pct": 2.0,
        "execution_realism": 0.8,
        "stability": 0.9,
        "goal_gap_pct": 1.5,
        "capital_authority": {
            "capital_authority_source": "capital_engine_state",
            "capital_authority_status": "authorized",
            "capital_authority_freshness": "fresh",
        },
    })
    pending["metadata"] = {
        "recommendation": {"action": "EXECUTE", "confidence": 0.82, "trained": True},
    }
    outcome = _settlement("decision-context", "corr-context", expected=10.0, realized=8.0)
    result = __import__("victor_ai_bot.omar.lifecycle_bridge", fromlist=["_observe_settled_outcome"])._observe_settled_outcome(
        SimpleNamespace(_omar=_Omar()),
        pending=pending,
        outcome=outcome,
    )
    assert result["ok"] is True
    context = captured["metadata"]["decision_context"]
    assert context["operator_intent"]["goal"]["target_amount"] == "10000"
    assert context["wealth_goal_context"]["goal_gap_pct"] == 1.5
    assert context["ai_recommendation"]["confidence"] == 0.82
    assert context["capital_authority"]["capital_authority_source"] == "capital_engine_state"

def test_production_shaped_physical_ledger_to_omar_learning_preserves_loss_and_lineage(tmp_path):
    """Exercise the real settlement payload -> physical SQLite ledger -> resolver -> OMAR path."""
    omar = _runtime(tmp_path, min_observations=1)
    decision_id = "decision-production-69"
    correlation_id = "corr-production-69"
    pending = _pending(decision_id, correlation_id, expected=12.0)
    pending["execution_id"] = "execution-production-69"
    pending["sizing_id"] = "sizing-production-69"
    pending["strategy_id"] = "strategy-production-69"
    pending["canonical_lineage"].update({
        "execution_id": "execution-production-69",
        "sizing_id": "sizing-production-69",
        "strategy_id": "strategy-production-69",
    })
    pending["context"].update({
        "strategy_id": "strategy-production-69",
        "wealth_goal_context": {"target_amount": 10000, "timeframe_days": 30},
        "ai_recommendation": {"action": "EXECUTE", "confidence": 0.82},
    })
    pending["operator_intent"] = {
        "aggression_mode": "balanced",
        "risk_multiplier": 0.7,
        "authority": "operator_intent_only",
    }
    pending["intent_fingerprint"] = "intent-production-69"
    omar._pending_decisions[decision_id] = pending

    writer = CanonicalCapitalWriteService()
    runtime = SimpleNamespace(
        _canonical_settlement_lineage={
            **pending["canonical_lineage"],
            "receipt_id": "receipt-production-69",
            "expected_net_usd": 12.0,
            "capital_authority": {"authority_id": "prime-production-69", "status": "authorized"},
            "internal_prime_authority": {"authority_id": "prime-production-69", "available": True},
            "prime_economics": {"borrow_cost_usd": 0.40},
            "context": {
                "b4_execution_quote": {
                    "raw_amount": 10**18,
                    "asset_decimals": 18,
                    "asset_price_usd": 1000.0,
                    "token": "0xprincipal",
                    "quote_id": "quote-production-69",
                }
            },
            "operator_intent": pending["operator_intent"],
            "intent_fingerprint": pending["intent_fingerprint"],
        }
    )
    payload = writer._annotate_settlement_payload(
        runtime,
        {"metadata": {"status": 1}},
        receipt_id="receipt-production-69",
        status=1,
        amount_in=500,
        submit_to_receipt_ms=81,
        route_id="route-1",
        gas_cost_wei=123,
        realized_after_usd=-0.80,
        net_realized_usd=-1.20,
        borrowing={"provider": "prime"},
        outcome_truth_verified=True,
        strategy_family="flash_arb",
    )
    metadata = payload["metadata"]
    metadata.update({
        "status": "settled",
        "source": "phase2_canonical_outcome_ledger",
        "expected_net_usd": 12.0,
        "realized_net_usd": -1.20,
        "settlement_verified": True,
        "truth_verified": True,
        "strategy_id": "strategy-production-69",
        "strategy_family": "flash_arb",
        "gas_cost_usd": 0.20,
        "canonical_lineage": {
            **metadata["canonical_lineage"],
            "strategy_id": "strategy-production-69",
        },
    })

    # Use the same top-level ledger envelope consumed by the production writer.
    payload.update({
        "transaction_id": "ledger-production-69",
        "ts_ms": 1234,
        "tx_type": "receipt_settlement",
        "receipt_id": "receipt-production-69",
    })
    ledger_repo = LedgerRepository(PersistenceDB(str(tmp_path / "state.sqlite3")))
    ledger_repo.append_transaction(chain="ethereum", payload=payload)

    ledger_runtime = SimpleNamespace(
        cfg=SimpleNamespace(chain=SimpleNamespace(name="ethereum")),
        _ledger_repo=ledger_repo,
    )
    settled = canonical_settled_outcome(
        ledger_runtime,
        tx_hash="receipt-production-69",
        decision_id=decision_id,
        correlation_id=correlation_id,
        opportunity_id="opp-1",
        execution_id="execution-production-69",
    )
    assert settled is not None
    assert settled["status"] == "settled"
    assert settled["truth_verified"] is True
    assert settled["settlement_verified"] is True
    assert settled["expected_net_usd"] == 12.0
    assert settled["realized_net_usd"] == -1.20
    assert settled["gas_cost_usd"] == 0.20
    assert settled["canonical_lineage"]["sizing_id"] == "sizing-production-69"
    assert settled["canonical_lineage"]["outcome_id"]

    learning_runtime = SimpleNamespace(_omar=omar)
    result = _observe_settled_outcome(learning_runtime, pending=pending, outcome=settled)
    assert result["learned"] is True
    assert result["decision_id"] == decision_id
    assert result["execution_id"] == "execution-production-69"
    assert result["outcome_id"] == settled["outcome_id"]
    assert result["sizing_id"] == "sizing-production-69"
    assert result["strategy_id"] == "strategy-production-69"
    assert result["expected_net_usd"] == 12.0
    assert result["realized_net_usd"] == -1.20
    assert result["expectation_error"] == -13.20
    assert result["gas_cost_usd"] == 0.20
    assert omar._real_learner.total_observations == 1

    event = omar._real_learner.last_recommendation
    assert event == {} or isinstance(event, dict)


def test_omar_reward_is_normalized_by_verified_usd_principal(tmp_path):
    cases = (
        ("small", 10.0, 1_000.0),
        ("large", 100.0, 10_000.0),
    )
    rewards = []
    for label, realized, principal in cases:
        omar = _runtime(tmp_path / label, min_observations=1)
        decision_id = f"decision-{label}"
        correlation_id = f"corr-{label}"
        pending = _pending(decision_id, correlation_id, expected=realized)
        omar._pending_decisions[decision_id] = pending
        settlement = _settlement(
            decision_id, correlation_id, expected=realized, realized=realized
        )
        settlement.update(
            {
                "principal_usd": principal,
                "principal_asset_token": "0xprincipal",
                "principal_quote_id": f"quote-{label}",
                "outcome_id": f"outcome-{label}",
                "receipt_id": f"receipt-{label}",
            }
        )
        result = omar.observe_outcome(
            decision_id=decision_id,
            ok=True,
            realized_net_usd=realized,
            expected_net_usd=realized,
            amount_in_wei=100,
            route_id="route-1",
            tx_hash=f"receipt-{label}",
            metadata={
                "settlement": settlement,
                "canonical_lineage": {
                    "decision_id": decision_id,
                    "correlation_id": correlation_id,
                },
                "source": "phase2_canonical_outcome_ledger",
            },
        )
        assert result["learned"] is True
        rewards.append(result["reward_bps"])
    assert rewards == [100.0, 100.0]


def test_omar_real_learner_deduplicates_outcome_id_across_restart(tmp_path):
    path = str(tmp_path / "learner.json")
    learner = OmarRealLearner(path=path, min_observations=1)
    outcome = {
        "outcome_id": "outcome-idempotent",
        "receipt_id": "receipt-idempotent",
        "strategy_family": "flash_arb",
        "ok": True,
    }
    first = learner.observe(
        state_key="ethereum|flash_arb|unknown",
        action="EXECUTE",
        reward=100.0,
        outcome=outcome,
    )
    duplicate = learner.observe(
        state_key="ethereum|flash_arb|unknown",
        action="EXECUTE",
        reward=100.0,
        outcome=outcome,
    )
    assert first["learned"] is True
    assert duplicate["duplicate"] is True
    assert learner.total_observations == 1

    recovered = OmarRealLearner(path=path, min_observations=1)
    assert recovered.total_observations == 1
    replay = recovered.observe(
        state_key="ethereum|flash_arb|unknown",
        action="EXECUTE",
        reward=100.0,
        outcome=outcome,
    )
    assert replay["duplicate"] is True
    assert recovered.total_observations == 1


def test_omar_learning_ledger_write_failure_does_not_update_policy(tmp_path, monkeypatch):
    learner = OmarRealLearner(path=str(tmp_path / "learner.json"), min_observations=1)
    monkeypatch.setattr(learner, "_append_event", lambda _payload: False)
    result = learner.observe(
        state_key="state",
        action="EXECUTE",
        reward=100.0,
        outcome={"outcome_id": "outcome-fail", "receipt_id": "receipt-fail", "ok": True},
    )
    assert result["ok"] is False
    assert result["reason"] == "learning_ledger_write_failed"
    assert learner.total_observations == 0


def test_omar_policy_snapshot_failure_recovers_from_durable_event_ledger(tmp_path, monkeypatch):
    path = str(tmp_path / "learner.json")
    learner = OmarRealLearner(path=path, min_observations=1)
    monkeypatch.setattr(learner, "save", lambda: False)
    result = learner.observe(
        state_key="state",
        action="EXECUTE",
        reward=100.0,
        outcome={"outcome_id": "outcome-recover", "receipt_id": "receipt-recover", "ok": True},
    )
    assert result["ok"] is False
    assert result["reason"] == "learning_policy_persistence_failed"
    assert result["ledger_durable"] is True

    recovered = OmarRealLearner(path=path, min_observations=1)
    assert recovered.total_observations == 1
    duplicate = recovered.observe(
        state_key="state",
        action="EXECUTE",
        reward=100.0,
        outcome={"outcome_id": "outcome-recover", "receipt_id": "receipt-recover", "ok": True},
    )
    assert duplicate["duplicate"] is True
    assert recovered.total_observations == 1


def test_omar_state_keys_are_partitioned_by_strategy_family_and_chain(tmp_path):
    learner = OmarRealLearner(path=str(tmp_path / "learner.json"), min_observations=1)
    base = {
        "chain": "ethereum",
        "strategy_family": "flash_arb",
        "capital_authority_status": "authorized",
        "capital_authority_freshness": "fresh",
    }
    flash_key = learner.state_key(base)
    mev_key = learner.state_key({**base, "strategy_family": "mev_arb"})
    polygon_key = learner.state_key({**base, "chain": "polygon"})
    assert flash_key != mev_key
    assert flash_key != polygon_key


def test_omar_untrained_fallback_is_observe_and_exploration_is_shadow_only(tmp_path):
    learner = OmarRealLearner(
        path=str(tmp_path / "learner.json"), epsilon=0.25, min_observations=1
    )
    context = {
        "chain": "ethereum",
        "strategy_family": "flash_arb",
        "capital_authority_status": "authorized",
        "capital_authority_freshness": "fresh",
        "learning_mode": "auto",
        "live_authority_active": False,
    }
    key = learner.state_key(context)
    learner._ensure(key)
    learner.q[key]["EXECUTE"] = 10.0
    learner.n[key] = 1
    learner._action_n[key]["EXECUTE"] = 20
    learner._action_successes[key]["EXECUTE"] = 20

    live = learner.recommend({**context, "exploration_seed": "same-seed"})
    assert live.action == "EXECUTE"
    assert live.reason == "learned_execution_action"
    assert 0.80 <= live.confidence <= 1.0

    untrained = OmarRealLearner(
        path=str(tmp_path / "untrained.json"), epsilon=0.25, min_observations=2
    ).recommend(context)
    assert untrained.action == "OBSERVE"
    assert untrained.trained is False

    explored = None
    for seed in range(1000):
        candidate = learner.recommend(
            {
                **context,
                "learning_mode": "shadow",
                "live_authority_active": False,
                "exploration_seed": str(seed),
            }
        )
        if candidate.reason == "shadow_exploration":
            explored = candidate
            break
    assert explored is not None


def test_learning_integrity_requires_verified_principal_quote_and_matching_family():
    pending = _pending("decision-principal", "corr-principal", expected=5.0)
    settled = _settlement(
        "decision-principal", "corr-principal", expected=5.0, realized=6.0
    )
    missing_principal = dict(settled)
    missing_principal["principal_usd"] = None
    result = validate_learning_transition(
        pending, missing_principal, decision_id="decision-principal"
    )
    assert result.allowed is False
    assert result.reason == "missing_or_invalid_principal_usd"

    missing_quote = dict(settled)
    missing_quote["principal_quote_id"] = ""
    result = validate_learning_transition(
        pending, missing_quote, decision_id="decision-principal"
    )
    assert result.allowed is False
    assert result.reason == "principal_quote_evidence_missing"

    wrong_family = dict(settled)
    wrong_family["strategy_family"] = "mev_arb"
    result = validate_learning_transition(
        pending, wrong_family, decision_id="decision-principal"
    )
    assert result.allowed is False
    assert result.reason == "strategy_family_mismatch"


def test_omar_legacy_absolute_usd_policy_is_not_loaded_as_return_bps(tmp_path):
    import json

    path = tmp_path / "legacy-policy.json"
    path.write_text(
        json.dumps(
            {
                "v": 1,
                "total_observations": 1,
                "q": {"legacy-state": {"EXECUTE": 40.0}},
                "n": {"legacy-state": 1},
            }
        ),
        encoding="utf-8",
    )
    (tmp_path / "legacy-policy.json.jsonl").write_text(
        json.dumps(
            {
                "event": "omar_real_outcome",
                "state_key": "legacy-state",
                "action": "EXECUTE",
                "reward": 40.0,
                "observations": 1,
            }
        )
        + "\\n",
        encoding="utf-8",
    )

    learner = OmarRealLearner(path=str(path), min_observations=1)
    assert learner.total_observations == 0
    assert learner.q == {}
    assert learner.n == {}
