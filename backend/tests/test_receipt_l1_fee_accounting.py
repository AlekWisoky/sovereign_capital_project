import asyncio
from types import SimpleNamespace

from victor_ai_bot import executor_events
from victor_ai_bot.pnl import PnLStore
from victor_ai_bot.runtime_services.runtime_receipt_facade import RuntimeReceiptFacade


def test_base_receipt_uses_actual_l1_fee_in_total_gas_cost():
    costs = RuntimeReceiptFacade._receipt_cost_components(
        {
            "gasUsed": "0x5208",
            "effectiveGasPrice": "0x3b9aca00",
            "l1Fee": "0x64",
            "l1GasUsed": "0x10",
            "l1GasPrice": "0x4",
        },
        chain_id=8453,
    )
    assert costs == {
        "l2_gas_cost_wei": 21000 * 1_000_000_000,
        "l1_fee_wei": 100,
        "total_gas_cost_wei": 21000 * 1_000_000_000 + 100,
        "complete": True,
        "reason_code": "ok",
    }


def test_base_receipt_without_l1_fee_is_incomplete():
    costs = RuntimeReceiptFacade._receipt_cost_components(
        {"gasUsed": "0x5208", "effectiveGasPrice": "0x3b9aca00"},
        chain_id=8453,
    )
    assert costs["complete"] is False
    assert costs["reason_code"] == "base_l1_fee_receipt_unavailable"
    assert costs["l1_fee_wei"] is None


def test_non_base_receipt_does_not_require_l1_fee_extension():
    costs = RuntimeReceiptFacade._receipt_cost_components(
        {"gasUsed": "0x5208", "effectiveGasPrice": "0x3b9aca00"},
        chain_id=1,
    )
    assert costs["complete"] is True
    assert costs["total_gas_cost_wei"] == 21000 * 1_000_000_000



def test_pnl_store_persists_base_l1_fee_and_signed_after_gas_profit(tmp_path, monkeypatch):
    token = "0x" + "11" * 20
    monkeypatch.setattr(
        executor_events,
        "decode_arb_executed",
        lambda _log: SimpleNamespace(token=token, profit=2, provider=1),
    )
    store = PnLStore(str(tmp_path / "pnl.sqlite"))

    async def run():
        await store.add_trade(
            {"chain": "base", "opportunity_id": "opp-l1", "tx_hash": "0xreceipt-l1"}
        )
        return await store.update_receipt(
            "0xreceipt-l1",
            {
                "status": "0x1",
                "gasUsed": "0x1",
                "effectiveGasPrice": "0x2",
                "l1Fee": "0x3",
                "logs": [{"address": "0xexecutor"}],
            },
            executor_address="0xexecutor",
            chain_weth=token,
            realized_gas_cost_in_profit_token_wei=5,
        )

    decoded = asyncio.run(run())
    assert decoded["realized_l1_fee_wei"] == "3"
    assert decoded["realized_gas_cost_wei"] == "5"
    assert decoded["realized_profit_after_gas_wei"] == "-3"



def test_receipt_after_gas_usd_preserves_successful_loss():
    assert RuntimeReceiptFacade._receipt_after_gas_usd_micro(
        status=1,
        receipt_cost_complete=True,
        profit_usd_micro=8_000_000,
        gas_usd_micro=10_000_000,
    ) == -2_000_000


def test_reverted_receipt_records_negative_gas_only():
    assert RuntimeReceiptFacade._receipt_after_gas_usd_micro(
        status=0,
        receipt_cost_complete=True,
        profit_usd_micro=None,
        gas_usd_micro=500_000,
    ) == -500_000


def test_receipt_without_observed_l2_gas_fields_is_incomplete_on_all_chains():
    for chain_id, receipt in (
        (1, {"gasUsed": "0x5208"}),
        (1, {"effectiveGasPrice": "0x3b9aca00"}),
        (8453, {"gasUsed": "0x5208", "effectiveGasPrice": "not-a-quantity", "l1Fee": "0x64"}),
    ):
        costs = RuntimeReceiptFacade._receipt_cost_components(receipt, chain_id=chain_id)
        assert costs["complete"] is False
        assert costs["reason_code"] == "receipt_gas_fields_unavailable"
