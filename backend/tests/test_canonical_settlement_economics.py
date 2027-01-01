from __future__ import annotations

from types import SimpleNamespace

from victor_ai_bot.bankroll import BankrollConfig, BankrollManager
from victor_ai_bot.money_loop_accounting import MoneyLoopAccounting
from victor_ai_bot.runtime_services import canonical_capital_write_service as canonical_writer_module
from victor_ai_bot.runtime_services.canonical_capital_write_service import CanonicalCapitalWriteService
from victor_ai_bot.runtime_services.runtime_receipt_facade import RuntimeReceiptFacade


def _tx(receipt_id: str, status: int, net: float) -> dict:
    return {
        "transaction_id": f"tx-{receipt_id}",
        "receipt_id": receipt_id,
        "tx_type": "receipt_settlement",
        "metadata": {
            "status": status,
            "amount_in_wei": 1_000,
            "principal_usd": 100.0,
            "principal_asset_token": "0x" + "11" * 20,
            "realized_after_gas_wei": 250 if status == 1 else 0,
            "realized_after_gas_usd": 1.25 if status == 1 else 0.0,
            "gas_cost_usd": 0.25,
            "borrow_cost_usd": 0.10,
            "net_realized_usd": net,
        },
    }


def test_settled_receipt_resolves_signed_pnl():
    e = MoneyLoopAccounting.from_ledger_transaction(_tx("loss", 0, -0.35))
    assert e.signed_pnl_usd == -0.35
    assert e.loss_usd == 0.35
    assert e.reinvestable_profit_usd == 0.0


def test_bankroll_signed_loss_controls_reinvestment():
    b = BankrollManager(BankrollConfig(auto_reinvest_enabled=True, reinvest_rate_pct=100, base_borrow_amount_wei=1000, max_borrow_amount_wei=10000))
    b.record_settled_outcome(MoneyLoopAccounting.from_ledger_transaction(_tx("loss", 0, -0.35)))
    assert b.state.realized_pnl_usd == -0.35
    assert b.state.realized_loss_usd == 0.35
    assert b.next_amount_in() == 1000


def test_positive_settled_profit_can_compound():
    b = BankrollManager(BankrollConfig(auto_reinvest_enabled=True, reinvest_rate_pct=100, base_borrow_amount_wei=1000, max_borrow_amount_wei=10000))
    b.record_settled_outcome(MoneyLoopAccounting.from_ledger_transaction(_tx("win", 1, 1.15)))
    assert b.state.realized_pnl_usd == 1.15
    assert b.state.reinvestable_profit_usd == 1.15
    assert b.state.realized_profit_wei == 0
    assert list(b.state.recent_returns) == [0.0115]
    assert b.next_amount_in() == 1000


def test_canonical_writer_passes_settled_economics_to_bankroll(monkeypatch):
    captured = {}
    def fake_commit(self, runtime, **kwargs):
        captured["state"] = runtime._bankroll.project_trade_state(**kwargs)
        return {"ok": True}
    monkeypatch.setattr(canonical_writer_module.CapitalWriteService, "commit_receipt_settlement", fake_commit)
    runtime = SimpleNamespace(
        _bankroll=BankrollManager(BankrollConfig(base_borrow_amount_wei=1000)),
        _canonical_settlement_lineage={
            "decision_id": "decision-test",
            "correlation_id": "correlation-test",
            "sizing_id": "sizing-test",
            "execution_id": "execution-test",
            "opportunity_id": "opportunity-test",
            "route_id": "route",
            "action": "flash_arb",
            "expected_net_usd": 0.0,
        },
    )
    tx = _tx("loss", 0, -0.35)
    out = CanonicalCapitalWriteService().commit_receipt_settlement(
        runtime, tx_payload=tx, tx_lines=[], receipt_id="loss", status=0, amount_in=1000,
        submit_to_receipt_ms=10, route_id="route", route_family="flash_arb", strategy_family="flash_arb",
        capture_lane_pending="private", realized_after_usd=0.0, borrow_cost_usd=0.10, net_realized_usd=-0.35,
        gas_cost_wei=1, profitability_chain={}, borrowing={}, loan_result={}, outcome_truth_verified=True,
        prime_transition=None,
    )
    assert captured["state"]["realized_pnl_usd"] == -0.35
    assert out["settledEconomics"]["signed_pnl_usd"] == -0.35


def test_canonical_writer_persists_signed_expectation_error():
    runtime = SimpleNamespace(
        _canonical_settlement_lineage={
            "decision_id": "decision-econ",
            "correlation_id": "correlation-econ",
            "sizing_id": "sizing-econ",
            "execution_id": "execution-econ",
            "opportunity_id": "opportunity-econ",
            "route_id": "route-econ",
            "action": "flash_arb",
            "expected_net_usd": 75.0,
        }
    )
    payload = CanonicalCapitalWriteService()._annotate_settlement_payload(
        runtime,
        {"metadata": {}},
        receipt_id="receipt-econ",
        status=0,
        amount_in=1000,
        submit_to_receipt_ms=10,
        route_id="route-econ",
        gas_cost_wei=1,
        realized_after_usd=0.0,
        net_realized_usd=-30.0,
        borrowing={},
        outcome_truth_verified=True,
    )
    assert payload["metadata"]["expected_net_usd"] == 75.0
    assert payload["metadata"]["realized_net_usd"] == -30.0
    assert payload["metadata"]["expectation_error"] == -105.0


def test_runtime_receipt_usd_net_preserves_losses():
    assert RuntimeReceiptFacade._explicit_usd_economics(
        {"realized_profit_after_gas_usd_micro": "-30000000"},
        {"terminal_profitability_authority": {"profitability": {"profit_after_costs_usd_micro": "75000000"}}},
    ) == (-30.0, 75.0)



def test_settled_receipt_without_verified_usd_principal_is_not_kelly_sample():
    payload = _tx("missing-principal", 1, 1.15)
    payload["metadata"].pop("principal_usd")
    economics = MoneyLoopAccounting.from_ledger_transaction(payload)
    assert economics.principal_usd is None
    b = BankrollManager(
        BankrollConfig(kelly_enabled=True, kelly_min_history=1, base_borrow_amount_wei=1000)
    )
    b.record_settled_outcome(economics)
    assert list(b.state.recent_returns) == []
    assert list(b.state.recent_results) == []


def test_reinvestable_usd_reserve_is_reduced_by_settled_losses():
    b = BankrollManager(BankrollConfig(auto_reinvest_enabled=True, base_borrow_amount_wei=1000))
    b.record_settled_outcome(MoneyLoopAccounting.from_ledger_transaction(_tx("profit", 1, 1.15)))
    assert b.state.reinvestable_profit_usd == 1.15
    b.record_settled_outcome(MoneyLoopAccounting.from_ledger_transaction(_tx("loss", 0, -0.75)))
    assert round(b.state.reinvestable_profit_usd, 8) == 0.40
    b.record_settled_outcome(MoneyLoopAccounting.from_ledger_transaction(_tx("larger-loss", 0, -0.60)))
    assert b.state.reinvestable_profit_usd == 0.0


def test_kelly_is_zero_for_no_or_nonpositive_expected_return():
    from collections import deque

    b = BankrollManager(BankrollConfig(kelly_enabled=True, kelly_min_fraction=0.10))
    assert b._kelly_fraction() == 0.0
    b.state.recent_returns = deque([-0.02, -0.01], maxlen=50)
    assert b._kelly_fraction() == 0.0


def test_money_loop_uses_verified_usd_principal_not_raw_wei():
    economics = MoneyLoopAccounting.from_ledger_transaction(_tx("principal", 1, 1.15))
    assert economics.principal_usd == 100.0
    assert economics.principal_asset_token == "0x" + "11" * 20


def test_legacy_wei_profit_does_not_create_usd_reinvestment_reserve():
    bankroll = BankrollManager(
        BankrollConfig(auto_reinvest_enabled=True, reinvest_rate_pct=100, base_borrow_amount_wei=1000)
    )
    bankroll.record_trade(success=True, realized_profit_after_gas_wei=500)
    assert bankroll.state.reinvestable_profit_usd == 0.0
    assert bankroll.next_amount_in() == 1000



def test_canonical_writer_derives_principal_from_final_b4_quote():
    runtime = SimpleNamespace(
        _canonical_settlement_lineage={
            "b4_execution_quote": {
                "quote_id": "quote-principal",
                "token": "0x" + "11" * 20,
                "raw_amount": 100_000_000,
                "asset_decimals": 6,
                "asset_price_usd": 2.0,
                "approved_notional_usd": 200.0,
            }
        }
    )
    payload = CanonicalCapitalWriteService()._annotate_settlement_payload(
        runtime,
        {"metadata": {}},
        receipt_id="receipt-principal",
        status=1,
        amount_in=100_000_000,
        submit_to_receipt_ms=10,
        route_id="route-principal",
        gas_cost_wei=1,
        realized_after_usd=2.0,
        net_realized_usd=2.0,
        borrowing={},
        outcome_truth_verified=False,
    )
    metadata = payload["metadata"]
    assert metadata["principal_usd"] == 200.0
    assert metadata["principal_asset_token"] == "0x" + "11" * 20
    assert metadata["principal_quote_id"] == "quote-principal"


def test_canonical_writer_does_not_invent_principal_without_b4_quote():
    payload = CanonicalCapitalWriteService()._annotate_settlement_payload(
        SimpleNamespace(_canonical_settlement_lineage={}),
        {"metadata": {}},
        receipt_id="receipt-no-principal",
        status=1,
        amount_in=100_000_000,
        submit_to_receipt_ms=10,
        route_id="route-no-principal",
        gas_cost_wei=1,
        realized_after_usd=2.0,
        net_realized_usd=2.0,
        borrowing={},
        outcome_truth_verified=False,
    )
    assert payload["metadata"]["principal_usd"] is None
