from __future__ import annotations

from types import SimpleNamespace

from victor_ai_bot.runtime_services import receipt_service as receipt_module
from victor_ai_bot.runtime_services.canonical_receipt_service import CanonicalReceiptService


class _Ledger:
    def transactions_all(self):
        return [{
            "transaction_id": "tx-1",
            "receipt_id": "receipt-1",
            "tx_type": "receipt_settlement",
            "metadata": {
                "status": 0,
                "amount_in_wei": 1000,
                "realized_after_gas_usd": 0.0,
                "gas_cost_usd": 0.25,
                "borrow_cost_usd": 0.10,
                "net_realized_usd": -0.35,
            },
        }]


def test_learning_receives_signed_settled_pnl(monkeypatch):
    captured = {}
    def fake_update(self, runtime, **kwargs):
        captured.update(kwargs)
    monkeypatch.setattr(receipt_module.ReceiptService, "update_decision_learning", fake_update)
    runtime = SimpleNamespace(_ledger=_Ledger())
    CanonicalReceiptService().update_decision_learning(
        runtime, route_id="route-1", rl_state="state-1", rl_action=2, amount_in=1000,
        expected_after=50, realized_after=0, status=0, tx_hash="receipt-1", mode="auto",
        latency_ms=4, submit_to_receipt_ms=20, aqe_action="EXECUTE", pending={"opportunity_id": "opp-1"},
        reward_trace={"reward": -0.1},
    )
    trace = captured["reward_trace"]
    assert trace["settled_net_pnl_usd"] == -0.35
    assert trace["settled_loss_usd"] == 0.35
    assert trace["reinvestable_profit_usd"] == 0.0
    assert trace["settled_receipt_id"] == "receipt-1"
    assert trace["settled_transaction_id"] == "tx-1"


def test_learning_is_suppressed_until_canonical_settlement_exists(monkeypatch):
    calls = []

    def fake_update(self, runtime, **kwargs):
        calls.append(kwargs)

    monkeypatch.setattr(receipt_module.ReceiptService, "update_decision_learning", fake_update)
    runtime = SimpleNamespace(_ledger=SimpleNamespace(transactions_all=lambda: []))

    CanonicalReceiptService().update_decision_learning(
        runtime,
        route_id="route-1",
        rl_state="state-1",
        rl_action=2,
        amount_in=1000,
        expected_after=50,
        realized_after=6000000,
        status=1,
        tx_hash="receipt-not-settled",
        mode="auto",
        latency_ms=4,
        submit_to_receipt_ms=20,
        aqe_action="EXECUTE",
        pending={"opportunity_id": "opp-1"},
        reward_trace={"reward": 0.1},
    )

    assert calls == []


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
        rl_state="",
        rl_action=-1,
        amount_in=100,
        expected_after=10,
        realized_after=9,
        status=1,
        tx_hash="0xabc",
        mode="auto",
        latency_ms=10,
        submit_to_receipt_ms=20,
        aqe_action="EXECUTE",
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
        reward_trace={},
    )

    assert captured["extra"]["canonical_decision_id"] == "decision_canonical_3"

