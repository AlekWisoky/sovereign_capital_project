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
