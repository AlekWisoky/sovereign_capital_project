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
