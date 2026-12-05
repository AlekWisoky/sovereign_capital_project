from types import SimpleNamespace

from fastapi.testclient import TestClient

from victor_ai_bot.runtime import RuntimeBundle
from victor_ai_bot.server import app
import victor_ai_bot.api_routes.intelligence_routes as intelligence_routes


class _Audit:
    def get(self, decision_id: str):
        return {"decision_id": str(decision_id), "opportunity_id": "opp-1", "route_id": "route-1"}

    def latest(self, limit: int):
        return []


class _Xai:
    def __init__(self):
        self.audit = _Audit()


class _LedgerRepo:
    def all_transactions(self, *, chain: str):
        assert chain == "base"
        return [
            {
                "tx_type": "receipt_settlement",
                "transaction_id": "ledger-1",
                "receipt_id": "0x" + "a" * 64,
                "ts_ms": 1700000000123,
                "metadata": {
                    "canonical_lineage": {
                        "decision_id": "decision-1",
                        "correlation_id": "corr-1",
                        "sizing_id": "size-1",
                        "execution_id": "exec-1",
                        "receipt_id": "receipt-1",
                        "outcome_id": "outcome-1",
                        "opportunity_id": "opp-1",
                        "route_id": "route-1",
                        "strategy_id": "strategy-1",
                    },
                    "settlement_verified": True,
                    "truth_verified": True,
                    "expected_net_usd": 10.0,
                    "realized_net_usd": 9.5,
                    "expectation_error": -0.5,
                    "admission_allowed": True,
                    "admission_reason_codes": [],
                    "governance_allowed": True,
                    "learning_recorded": True,
                    "capital_authority": {"private_secret": "must-not-be-returned"},
                },
            },
        ]


def test_xai_decision_adds_exact_allowlisted_canonical_settlement(monkeypatch):
    monkeypatch.setattr(
        intelligence_routes,
        "xai_engine",
        lambda *, data_dir, chain: _Xai(),
    )
    runtime = SimpleNamespace(
        cfg=SimpleNamespace(chain=SimpleNamespace(name="base")),
        _ledger_repo=_LedgerRepo(),
    )
    app.dependency_overrides[RuntimeBundle.dep] = lambda request=None: runtime
    client = TestClient(app)
    try:
        response = client.get("/api/xai/decision/decision-1")
        assert response.status_code == 200
        body = response.json()
        settlement = body["canonical_settlement"]
        assert settlement["decision_id"] == "decision-1"
        assert settlement["source"] == "phase2_canonical_outcome_ledger"
        assert settlement["status"] == "settled"
        assert settlement["settlement_verified"] is True
        assert settlement["expected_net_usd"] == 10.0
        assert settlement["realized_net_usd"] == 9.5
        assert settlement["canonical_lineage"]["sizing_id"] == "size-1"
        assert settlement["canonical_lineage"]["execution_id"] == "exec-1"
        assert settlement["canonical_lineage"]["strategy_id"] == "strategy-1"
        assert settlement["settled_ts_ms"] == 1700000000123
        assert settlement["metadata"]["governance_allowed"] is True
        assert settlement["metadata"]["admission_allowed"] is True
        assert settlement["metadata"]["learning_recorded"] is True
        assert "capital_authority" not in settlement["metadata"]
        assert "ledger_transaction" not in settlement
        assert "private_secret" not in response.text
    finally:
        app.dependency_overrides.pop(RuntimeBundle.dep, None)


def test_xai_decision_settlement_projection_requires_exact_decision_identity(monkeypatch):
    monkeypatch.setattr(
        intelligence_routes,
        "xai_engine",
        lambda *, data_dir, chain: _Xai(),
    )

    class _WrongDecisionLedger(_LedgerRepo):
        def all_transactions(self, *, chain: str):
            rows = super().all_transactions(chain=chain)
            rows[0]["metadata"]["canonical_lineage"]["decision_id"] = "another-decision"
            return rows

    runtime = SimpleNamespace(
        cfg=SimpleNamespace(chain=SimpleNamespace(name="base")),
        _ledger_repo=_WrongDecisionLedger(),
    )
    app.dependency_overrides[RuntimeBundle.dep] = lambda request=None: runtime
    client = TestClient(app)
    try:
        response = client.get("/api/xai/decision/decision-1")
        assert response.status_code == 200
        assert response.json()["canonical_settlement"] is None
    finally:
        app.dependency_overrides.pop(RuntimeBundle.dep, None)


def test_xai_engine_uses_canonical_decision_id_and_restores_recent_audit_after_restart(tmp_path):
    from victor_ai_bot.caq_kds.xai import XAIEngine

    first = XAIEngine(data_dir=str(tmp_path), chain="base")
    explanation = first.build(
        chain="base",
        kind="trade",
        mode="auto",
        ok=True,
        decision_id="decision_canonical_1",
        opportunity_id="opp-1",
        route_id="route-1",
    )
    assert explanation.decision_id == "decision_canonical_1"
    first.audit.log(explanation)

    restarted = XAIEngine(data_dir=str(tmp_path), chain="base")
    restored = restarted.audit.get("decision_canonical_1")
    assert restored == explanation.as_dict()


def test_decision_engine_passes_canonical_identity_to_xai_build(monkeypatch, tmp_path):
    import victor_ai_bot.decision_engine as decision_module
    from victor_ai_bot.decision_engine import DecisionEngine

    captured = {}

    class _Audit:
        def log(self, explanation):
            captured["logged_id"] = explanation.decision_id

    class _Xai:
        audit = _Audit()

        def build(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(decision_id=kwargs["decision_id"])

    monkeypatch.setattr(decision_module, "xai_engine", lambda **kwargs: _Xai())
    monkeypatch.setattr(decision_module, "reliability_tracker", lambda **kwargs: SimpleNamespace(observe=lambda **kw: None))
    engine = DecisionEngine(chain_name="base", data_dir=str(tmp_path), brain_mode="auto")
    engine.on_trade_result(
        route_id="route-1",
        rl_state="",
        rl_action_index=-1,
        amount_in_wei=100,
        expected_after_costs_wei=10,
        realized_after_gas_wei=9,
        ok=True,
        tx_hash="0xabc",
        extra={"canonical_decision_id": "decision_canonical_2"},
    )

    assert captured["decision_id"] == "decision_canonical_2"
    assert captured["logged_id"] == "decision_canonical_2"


def test_receipt_service_propagates_decision_identity_from_execution_lineage():
    from victor_ai_bot.runtime_services.receipt_service import ReceiptService

    captured = {}

    class _Decision:
        def on_trade_result(self, **kwargs):
            captured.update(kwargs)

    runtime = SimpleNamespace(_decision=_Decision())
    service = object.__new__(ReceiptService)
    service.update_decision_learning(
        runtime,
        route_id="route-1",
        pending={
            "opportunity_id": "opp-1",
            "pending_context": {
                "execution_lineage": {
                    "decision_id": "decision_canonical_3",
                    "correlation_id": "corr-3",
                    "execution_id": "execution-3",
                }
            },
        },
        status=1,
        capture_lane_pending="private",
        capture_relay_pending="relay",
        expected_after=10,
        realized_after=9,
        submit_to_receipt_ms=20,
    )

    assert captured["extra"]["canonical_decision_id"] == "decision_canonical_3"


def test_xai_engine_uses_canonical_decision_id_and_restores_recent_audit_after_restart(tmp_path):
    from victor_ai_bot.caq_kds.xai import XAIEngine

    first = XAIEngine(data_dir=str(tmp_path), chain="base")
    explanation = first.build(
        chain="base",
        kind="trade",
        mode="auto",
        ok=True,
        decision_id="decision_canonical_1",
        opportunity_id="opp-1",
        route_id="route-1",
    )
    assert explanation.decision_id == "decision_canonical_1"
    first.audit.log(explanation)

    restarted = XAIEngine(data_dir=str(tmp_path), chain="base")
    restored = restarted.audit.get("decision_canonical_1")
    assert restored == explanation.as_dict()


def test_decision_engine_passes_canonical_identity_to_xai_build(monkeypatch, tmp_path):
    import victor_ai_bot.decision_engine as decision_module
    from victor_ai_bot.decision_engine import DecisionEngine

    captured = {}

    class _Audit:
        def log(self, explanation):
            captured["logged_id"] = explanation.decision_id

    class _Xai:
        audit = _Audit()

        def build(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(decision_id=kwargs["decision_id"])

    monkeypatch.setattr(decision_module, "xai_engine", lambda **kwargs: _Xai())
    monkeypatch.setattr(
        decision_module,
        "reliability_tracker",
        lambda **kwargs: SimpleNamespace(observe=lambda **kw: None),
    )
    engine = DecisionEngine(chain_name="base", data_dir=str(tmp_path), brain_mode="auto")
    engine.on_trade_result(
        route_id="route-1",
        rl_state="",
        rl_action_index=-1,
        amount_in_wei=100,
        expected_after_costs_wei=10,
        realized_after_gas_wei=9,
        ok=True,
        tx_hash="0xabc",
        extra={"canonical_decision_id": "decision_canonical_2"},
    )

    assert captured["decision_id"] == "decision_canonical_2"
    assert captured["logged_id"] == "decision_canonical_2"


def test_receipt_service_propagates_decision_identity_from_execution_lineage():
    from victor_ai_bot.runtime_services.receipt_service import ReceiptService

    captured = {}

    class _Decision:
        def on_trade_result(self, **kwargs):
            captured.update(kwargs)

    runtime = SimpleNamespace(_decision=_Decision())
    service = object.__new__(ReceiptService)
    service.update_decision_learning(
        runtime,
        route_id="route-1",
        pending={
            "opportunity_id": "opp-1",
            "pending_context": {
                "execution_lineage": {
                    "decision_id": "decision_canonical_3",
                    "correlation_id": "corr-3",
                    "execution_id": "execution-3",
                }
            },
        },
        status=1,
        capture_lane_pending="private",
        capture_relay_pending="relay",
        expected_after=10,
        realized_after=9,
        submit_to_receipt_ms=20,
    )

    assert captured["extra"]["canonical_decision_id"] == "decision_canonical_3"
