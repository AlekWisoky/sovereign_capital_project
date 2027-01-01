from victor_ai_bot.omar.config import OmarConfig
from victor_ai_bot.omar.learning_integrity import validate_learning_transition
from victor_ai_bot.omar.real_learning import OmarRealLearner
from victor_ai_bot.omar.runtime import OmarRuntime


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


def _settlement(options=None):
    values = dict(options or {})
    decision_id = values.get("decision_id", "decision-1")
    correlation_id = values.get("correlation_id", "corr-1")
    expected = values.get("expected", 100.0)
    realized = values.get("realized", 70.0)
    verified = values.get("verified", True)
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
        "amount_in_wei": 100,
        "gas_cost_usd": 0.2,
        "slippage_bps": 3.0,
        "latency_ms": 80,
        "truth_verified": verified,
        "settlement_verified": verified,
        "strategy_family": "flash_arb",
        "principal_usd": 1000.0,
        "principal_asset_token": "0xprincipal",
        "principal_quote_id": "quote-1",
        "tx_hash": "0xtx-1",
        "receipt_id": "receipt-1",
    }


def _runtime(tmp_path, min_observations=1):
    learner_path = str(tmp_path / "omar.json")
    omar = OmarRuntime(
        OmarConfig(
            enabled=True,
            real_learning_enabled=True,
            real_learning_min_observations=min_observations,
        ),
        chain_name="ethereum",
    )
    omar.learning_path = learner_path
    omar._real_learner = OmarRealLearner(
        path=learner_path, min_observations=min_observations
    )
    return omar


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
        settlement = _settlement({
            "decision_id": decision_id,
            "correlation_id": correlation_id,
            "expected": realized,
            "realized": realized,
        })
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
    settled = _settlement({
        "decision_id": "decision-principal",
        "correlation_id": "corr-principal",
        "expected": 5.0,
        "realized": 6.0,
    })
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
