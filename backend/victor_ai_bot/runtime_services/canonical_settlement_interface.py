from __future__ import annotations

import sqlite3
from typing import Any, Mapping

_SETTLEMENT_TX_TYPE = "receipt_settlement"


def _text(value: Any) -> str:
    return str(value or "").strip()


def _dict(value: Any) -> dict[str, Any]:
    return dict(value) if isinstance(value, Mapping) else {}


def _chain_name(runtime: Any) -> str:
    return _text(getattr(getattr(getattr(runtime, "cfg", None), "chain", None), "name", ""))


def _transactions(runtime: Any) -> list[dict[str, Any]]:
    repo = getattr(runtime, "_ledger_repo", None)
    if repo is None:
        return []
    try:
        if callable(getattr(repo, "all_transactions", None)):
            rows = repo.all_transactions(chain=_chain_name(runtime))
        elif callable(getattr(repo, "transactions_tail", None)):
            rows = repo.transactions_tail(chain=_chain_name(runtime), limit=5000)
        else:
            return []
    except (AttributeError, KeyError, OSError, RuntimeError, TypeError, ValueError, sqlite3.Error):
        return []
    return [dict(row) for row in list(rows or []) if isinstance(row, Mapping)]


def _transactions_for_decision(runtime: Any, decision_id: str) -> list[dict[str, Any]]:
    repo = getattr(runtime, "_ledger_repo", None)
    finder = getattr(repo, "transactions_by_decision_id", None)
    if not callable(finder):
        return _transactions(runtime)
    try:
        rows = finder(
            chain=_chain_name(runtime),
            decision_id=_text(decision_id),
            tx_type=_SETTLEMENT_TX_TYPE,
        )
    except (AttributeError, KeyError, OSError, RuntimeError, TypeError, ValueError, sqlite3.Error):
        # An unavailable expression index or transient SQLite failure must not
        # break the canonical read path; fall back to the bounded ledger reader.
        return _transactions(runtime)
    if rows is None:
        return _transactions(runtime)
    return [dict(row) for row in list(rows or []) if isinstance(row, Mapping)]


def _normalize(row: Mapping[str, Any]) -> dict[str, Any]:
    metadata = _dict(row.get("metadata"))
    lineage = _dict(metadata.get("canonical_lineage"))
    execution_lineage = _dict(metadata.get("execution_lineage"))

    def first(*keys: str, default: Any = None) -> Any:
        for key in keys:
            if metadata.get(key) not in (None, ""):
                return metadata[key]
        return default

    return {
        "status": "settled",
        "source": "phase2_canonical_outcome_ledger",
        "transaction_id": _text(row.get("transaction_id")),
        "tx_hash": _text(row.get("receipt_id") or metadata.get("tx_hash") or metadata.get("txHash")),
        "receipt_id": _text(metadata.get("receipt_id") or row.get("receipt_id")),
        "decision_id": _text(first("canonical_decision_id", "decision_id", default=lineage.get("decision_id") or execution_lineage.get("decision_id"))),
        "correlation_id": _text(first("correlation_id", default=lineage.get("correlation_id") or execution_lineage.get("correlation_id"))),
        "execution_id": _text(first("execution_id", default=lineage.get("execution_id") or execution_lineage.get("execution_id"))),
        "outcome_id": _text(first("outcome_id", default=lineage.get("outcome_id"))),
        "sizing_id": _text(first("sizing_id", default=lineage.get("sizing_id") or execution_lineage.get("sizing_id"))),
        "opportunity_id": _text(first("opportunity_id", "opportunityId", default=lineage.get("opportunity_id"))),
        "route_id": _text(first("route_id", "routeId", default=lineage.get("route_id"))),
        "action": _text(first("action", "aqe_action", default=lineage.get("action"))),
        "strategy_id": _text(first("strategy_id", "strategyId", default=lineage.get("strategy_id"))),
        "strategy_family": _text(first("strategy_family", "strategyFamily", "family")),
        "ok": bool(first("ok", default=True)),
        "expected_net_usd": first("expected_net_usd", "expectedNetUsd"),
        "realized_net_usd": first("realized_net_usd", "realizedNetUsd"),
        "amount_in_wei": first("amount_in_wei", "amountInWei"),
        "gas_cost_usd": first("gas_cost_usd", "gasCostUsd"),
        "gas_cost_wei": first("gas_cost_wei", "gasCostWei"),
        "slippage_bps": first("slippage_bps", "slippageBps"),
        "latency_ms": first("latency_ms", "latencyMs"),
        "borrow_cost_usd": first("borrow_cost_usd", "borrowCostUsd"),
        "principal_usd": first("principal_usd", "principalUsd"),
        "principal_asset_token": _text(first("principal_asset_token", "principalAssetToken", default="")),
        "principal_quote_id": _text(first("principal_quote_id", "principalQuoteId", default="")),
        "prime_economics": _dict(metadata.get("prime_economics") or metadata.get("borrowing_economics")),
        "capital_demand": _dict(metadata.get("capital_demand") or metadata.get("capitalDemand")),
        "capital_authority": _dict(metadata.get("capital_authority") or metadata.get("capitalAuthority")),
        "internal_prime_authority": _dict(metadata.get("internal_prime_authority") or metadata.get("internalPrimeAuthority")),
        "truth_verified": bool(first("truth_verified", "outcome_truth_verified", "verified", default=False)),
        "settlement_verified": bool(first("settlement_verified", "truth_verified", "outcome_truth_verified", "verified", default=False)),
        "canonical_lineage": {
            "decision_id": _text(lineage.get("decision_id") or execution_lineage.get("decision_id") or metadata.get("canonical_decision_id") or metadata.get("decision_id")),
            "correlation_id": _text(lineage.get("correlation_id") or execution_lineage.get("correlation_id") or metadata.get("correlation_id")),
            "sizing_id": _text(lineage.get("sizing_id") or execution_lineage.get("sizing_id") or metadata.get("sizing_id")),
            "execution_id": _text(lineage.get("execution_id") or execution_lineage.get("execution_id") or metadata.get("execution_id")),
            "receipt_id": _text(lineage.get("receipt_id") or metadata.get("receipt_id") or row.get("receipt_id")),
            "outcome_id": _text(lineage.get("outcome_id") or metadata.get("outcome_id")),
            "opportunity_id": _text(lineage.get("opportunity_id") or metadata.get("opportunity_id") or metadata.get("opportunityId")),
            "route_id": _text(lineage.get("route_id") or metadata.get("route_id") or metadata.get("routeId")),
            "action": _text(lineage.get("action") or metadata.get("action") or metadata.get("aqe_action")),
            "strategy_id": _text(lineage.get("strategy_id") or metadata.get("strategy_id") or metadata.get("strategyId")),
        },
        "metadata": metadata,
        "ledger_transaction": dict(row),
    }


def canonical_settled_outcomes(runtime: Any) -> list[dict[str, Any]]:
    """Read all exact canonical settled outcomes from the physical ledger."""
    rows = [row for row in _transactions(runtime) if _text(row.get("tx_type")) == _SETTLEMENT_TX_TYPE]
    outcomes = [_normalize(row) for row in rows]
    outcomes.sort(key=lambda item: (int(item["ledger_transaction"].get("ts_ms") or 0), str(item.get("outcome_id") or "")))
    return outcomes


def canonical_settled_outcome(
    runtime: Any,
    *,
    tx_hash: str = "",
    decision_id: str = "",
    correlation_id: str = "",
    opportunity_id: str = "",
    execution_id: str = "",
) -> dict[str, Any] | None:
    """Read one exact canonical settled outcome from the physical ledger."""
    decision_identity = _text(decision_id)
    source_rows = _transactions_for_decision(runtime, decision_identity) if decision_identity else _transactions(runtime)
    rows = [row for row in source_rows if _text(row.get("tx_type")) == _SETTLEMENT_TX_TYPE]
    matches = []
    for row in rows:
        normalized = _normalize(row)
        if tx_hash and normalized["tx_hash"] != _text(tx_hash):
            continue
        if decision_id and normalized["decision_id"] != _text(decision_id):
            continue
        if correlation_id and normalized["correlation_id"] != _text(correlation_id):
            continue
        if opportunity_id and normalized["opportunity_id"] != _text(opportunity_id):
            continue
        if execution_id and normalized["execution_id"] != _text(execution_id):
            continue
        matches.append(normalized)
    if not matches:
        return None
    matches.sort(key=lambda item: int(item["ledger_transaction"].get("ts_ms") or 0), reverse=True)
    return matches[0]


__all__ = ["canonical_settled_outcome", "canonical_settled_outcomes"]
