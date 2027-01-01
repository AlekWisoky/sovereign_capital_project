from victor_ai_bot.omar.learning_integrity import validate_learning_transition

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

def test_learning_integrity_rejects_authority_and_lineage_mutations():
    pending = _pending("decision-negative", "corr-negative", expected=12.0)
    settled = _settlement({"decision_id": "decision-negative", "correlation_id": "corr-negative", "expected": 12.0, "realized": 15.0})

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
    settled = _settlement({"decision_id": "decision-identities", "correlation_id": "corr-identities", "expected": 5.0, "realized": 6.0})
    for field in ("execution_id", "outcome_id", "sizing_id", "opportunity_id", "route_id"):
        outcome = dict(settled)
        outcome[field] = ""
        result = validate_learning_transition(pending, outcome, decision_id="decision-identities")
        assert result.allowed is False
        assert result.reason == f"missing_{field}"

def test_learning_integrity_rejects_unsettled_outcome_before_economic_processing():
    pending = _pending("decision-pending", "corr-pending", expected=8.0)
    outcome = _settlement({"decision_id": "decision-pending", "correlation_id": "corr-pending", "expected": 8.0, "realized": 9.0})
    outcome["status"] = "pending"
    outcome["realized_net_usd"] = None
    result = validate_learning_transition(pending, outcome, decision_id="decision-pending")
    assert result.allowed is False
    assert result.reason == "outcome_not_canonically_settled"
