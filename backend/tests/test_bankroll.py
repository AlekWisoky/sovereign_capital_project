from victor_ai_bot.bankroll import BankrollManager, BankrollConfig
from victor_ai_bot.money_loop_accounting import MoneyLoopAccounting

_ASSET = "0x" + "1" * 40


def _settled(pnl_usd: float, *, amount_in_wei: int = 1000, asset: str = _ASSET):
    return MoneyLoopAccounting.from_settlement_payload({
        "receipt_id": "bankroll-test",
        "transaction_id": "tx-bankroll-test",
        "metadata": {
            "status": 1 if pnl_usd >= 0 else 0,
            "amount_in_wei": amount_in_wei,
            "amount_in_usd": 10.0,
            "input_asset_address": asset,
            "realized_after_gas_wei": max(0, int(amount_in_wei * pnl_usd / 10.0)),
            "realized_after_gas_usd": max(0.0, pnl_usd),
            "net_realized_usd": pnl_usd,
        },
    })


def test_bankroll_no_reinvest():
    m = BankrollManager(BankrollConfig(auto_reinvest_enabled=False, reinvest_rate_pct=50, base_borrow_amount_wei=1000, max_borrow_amount_wei=0))
    assert m.next_amount_in() == 1000
    m.record_trade(success=True, realized_profit_after_gas_wei=500)
    assert m.next_amount_in() == 1000


def test_bankroll_with_reinvest_and_cap():
    m = BankrollManager(BankrollConfig(auto_reinvest_enabled=True, reinvest_rate_pct=50, reinvest_asset_address=_ASSET, base_borrow_amount_wei=1000, max_borrow_amount_wei=1200))
    m.record_settled_outcome(_settled(10.0))
    assert m.state.reinvestable_profit_wei == 1000
    assert m.next_amount_in() == 1200


def test_bankroll_derisk_on_fail_streak():
    m = BankrollManager(BankrollConfig(auto_reinvest_enabled=True, reinvest_rate_pct=100, reinvest_asset_address=_ASSET, base_borrow_amount_wei=1000, max_borrow_amount_wei=0))
    m.record_settled_outcome(_settled(10.0))
    assert m.next_amount_in() == 2000
    m.record_settled_outcome(_settled(-0.1))
    m.record_settled_outcome(_settled(-0.1))
    assert m.next_amount_in() == 1000


def test_bankroll_final_cap_is_enforced_after_fail_streak():
    m = BankrollManager(BankrollConfig(base_borrow_amount_wei=2000, max_borrow_amount_wei=1200))
    m.record_trade(success=False, realized_profit_after_gas_wei=0)
    m.record_trade(success=False, realized_profit_after_gas_wei=0)
    assert m.next_amount_in() == 1200


def test_bankroll_does_not_reinvest_unmatched_or_unconfigured_asset_profit():
    no_asset = BankrollManager(BankrollConfig(auto_reinvest_enabled=True, reinvest_rate_pct=100, base_borrow_amount_wei=1000))
    no_asset.record_trade(success=True, realized_profit_after_gas_wei=1000)
    assert no_asset.next_amount_in() == 1000
    assert no_asset.reinvestment_status()["reason_code"] == "reinvestment_asset_unconfigured"

    mismatched = BankrollManager(BankrollConfig(auto_reinvest_enabled=True, reinvest_rate_pct=100, reinvest_asset_address=_ASSET, base_borrow_amount_wei=1000))
    mismatched.record_settled_outcome(_settled(10.0, asset="0x" + "2" * 40))
    assert mismatched.next_amount_in() == 1000
    assert mismatched.reinvestment_status()["reason_code"] == "reinvestment_asset_basis_unavailable"
