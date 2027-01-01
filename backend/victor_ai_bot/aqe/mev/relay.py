from __future__ import annotations

import hashlib
import re
import time
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Dict, Optional
from urllib.parse import urlsplit

from ...rpc import JsonRpcClient, RpcResult
from ...execution_capture.endpoint_quality import EndpointQualityStore


_EVENT_WRITE_EXCEPTIONS = (AttributeError, KeyError, OSError, RuntimeError, TypeError, ValueError)
_HASH_PATTERN = re.compile(r"^0x[0-9a-fA-F]{64}$")


def _mapping(value: Any) -> dict[str, Any]:
    return dict(value) if isinstance(value, Mapping) else {}


def build_execution_event_identity(
    *,
    decision: Any,
    opportunity: Any,
    execution_identity: Any,
) -> dict[str, str]:
    """Project existing canonical lineage; never mint or substitute identities."""
    decision_meta = _mapping(getattr(decision, "metadata", None))
    meta = _mapping(getattr(opportunity, "meta", None))
    brain = _mapping(meta.get("brain"))
    lineage = _mapping(meta.get("canonical_lineage"))
    execution_lineage = _mapping(decision_meta.get("execution_lineage"))
    return {
        "decision_id": str(
            getattr(execution_identity, "decision_id", "")
            or decision_meta.get("canonical_decision_id")
            or brain.get("canonical_decision_id")
            or lineage.get("decision_id")
            or ""
        ).strip(),
        "sizing_id": str(
            decision_meta.get("sizing_id")
            or execution_lineage.get("sizing_id")
            or brain.get("sizing_id")
            or lineage.get("sizing_id")
            or meta.get("sizing_id")
            or ""
        ).strip(),
        "execution_id": str(
            getattr(execution_identity, "execution_id", "")
            or decision_meta.get("execution_id")
            or brain.get("execution_id")
            or lineage.get("execution_id")
            or ""
        ).strip(),
        "receipt_id": "",
        "route_id": str(
            getattr(opportunity, "route_id", "")
            or meta.get("route_id")
            or ""
        ).strip(),
        "correlation_id": str(
            getattr(execution_identity, "correlation_id", "")
            or decision_meta.get("correlation_id")
            or brain.get("correlation_id")
            or lineage.get("correlation_id")
            or ""
        ).strip(),
    }


def provider_key(endpoint: Any) -> str:
    """Return a host-only provider key; never persist credentials or URL query data."""
    raw = str(endpoint or "").strip()
    try:
        host = (urlsplit(raw).hostname or "").lower().strip(".")
    except ValueError:
        host = ""
    if not host:
        return "unknown_provider"
    if host == "flashbots.net" or host.endswith(".flashbots.net"):
        return "flashbots"
    if "bloxroute" in host or "blxrbdn" in host:
        return "bloxroute"
    if "eden" in host:
        return "eden"
    if "mevblocker" in host:
        return "mev_blocker"
    if "titan" in host:
        return "titan"
    return host[:128]


def submission_identity(value: Any) -> str:
    """Accept only a 32-byte provider submission/transaction identifier."""
    candidate = str(value or "").strip()
    if _HASH_PATTERN.fullmatch(candidate):
        return candidate.lower()
    if isinstance(value, Mapping):
        for key in ("bundleHash", "bundle_hash", "txHash", "tx_hash", "transactionHash"):
            candidate = str(value.get(key) or "").strip()
            if _HASH_PATTERN.fullmatch(candidate):
                return candidate.lower()
    return ""


def _event_id(event_type: str, identity: Mapping[str, Any], *parts: Any) -> str:
    material = "|".join(
        [str(event_type or "").upper(), *(str(identity.get(key) or "") for key in (
            "decision_id", "sizing_id", "execution_id", "route_id"
        )), *(str(part or "") for part in parts)]
    )
    return f"exec_{event_type.lower()}_{hashlib.sha256(material.encode('utf-8')).hexdigest()[:40]}"


def append_execution_event(
    repository: Any,
    *,
    event_type: str,
    identity: Mapping[str, Any],
    payload: Mapping[str, Any],
    event_key: str,
    occurred_ts_ms: int | None = None,
) -> dict[str, Any]:
    if repository is None:
        raise ValueError("execution_event_journal_unavailable")
    normalized_identity = {
        key: str(identity.get(key) or "").strip()
        for key in ("decision_id", "sizing_id", "execution_id", "receipt_id", "route_id")
    }
    if not any(normalized_identity.values()):
        raise ValueError("execution_event_canonical_identity_required")
    return repository.append_event({
        "event_id": _event_id(event_type, normalized_identity, event_key),
        "event_type": str(event_type).upper(),
        "occurred_ts_ms": int(occurred_ts_ms or time.time() * 1000),
        **normalized_identity,
        "payload": dict(payload or {}),
    })


def record_simulation_pass(
    repository: Any,
    *,
    identity: Mapping[str, Any],
    chain_id: int,
    block_number: int,
    calldata_sha256: str,
    simulation: Mapping[str, Any],
) -> dict[str, Any]:
    safe_blocks = {
        str(key): {
            "tag": str(value.get("tag") or ""),
            "ok": bool(value.get("ok", False)),
        }
        for key, value in dict(simulation or {}).items()
        if isinstance(value, Mapping)
    }
    if not safe_blocks or not all(value["ok"] for value in safe_blocks.values()):
        raise ValueError("execution_simulation_pass_evidence_incomplete")
    return append_execution_event(
        repository,
        event_type="SIM_PASS",
        identity=identity,
        event_key=f"{int(block_number)}:{calldata_sha256}",
        payload={
            "chain_id": int(chain_id),
            "block_number": int(block_number),
            "calldata_sha256": str(calldata_sha256),
            "simulations": safe_blocks,
            "evidence_source": "executor_pre_submission_simulation",
        },
    )


def record_submission_accepted(
    repository: Any,
    *,
    identity: Mapping[str, Any],
    provider: str,
    method: str,
    submission_id: str,
    submission_kind: str,
    chain_id: int,
    latency_ms: float | None = None,
    max_block_number: int | None = None,
) -> dict[str, Any]:
    normalized_id = submission_identity(submission_id)
    if not normalized_id:
        raise ValueError("relay_submission_identity_missing")
    return append_execution_event(
        repository,
        event_type="SENT",
        identity=identity,
        event_key=f"{provider}:{method}:{normalized_id}",
        payload={
            "chain_id": int(chain_id),
            "provider": str(provider or "unknown_provider"),
            "provider_method": str(method),
            "submission_id": normalized_id,
            "submission_kind": str(submission_kind),
            "accepted": True,
            "latency_ms": max(0.0, float(latency_ms or 0.0)),
            "max_block_number": (
                int(max_block_number) if max_block_number is not None else None
            ),
            "evidence_source": "provider_rpc_acceptance",
        },
    )


def record_explicit_outbid(
    repository: Any,
    *,
    identity: Mapping[str, Any],
    provider: str,
    trace: Mapping[str, Any],
    chain_id: int,
) -> dict[str, Any] | None:
    """Record OUTBID only when a provider trace explicitly says so and identifies evidence."""
    status = str(trace.get("status") or trace.get("result") or "").strip().lower()
    if status not in {"outbid", "lost_to_competitor"}:
        return None
    evidence_source = str(trace.get("evidence_source") or "").strip()
    evidence_id = str(
        trace.get("evidence_id")
        or trace.get("builder_bid_id")
        or trace.get("competing_bundle_hash")
        or ""
    ).strip()
    bundle_hash = submission_identity(trace.get("bundle_hash") or trace.get("bundleHash"))
    if not evidence_source or not evidence_id or not bundle_hash:
        return None
    payload = {
        "chain_id": int(chain_id),
        "provider": str(provider or "unknown_provider"),
        "evidence_source": evidence_source[:128],
        "evidence_id": evidence_id[:256],
        "bundle_hash": bundle_hash,
        "status": status,
    }
    competing_hash = submission_identity(
        trace.get("competing_bundle_hash") or trace.get("competingBundleHash")
    )
    if competing_hash:
        payload["competing_bundle_hash"] = competing_hash
    for key in ("own_bid_wei", "winning_bid_wei", "target_block"):
        value = trace.get(key)
        if value is not None:
            try:
                payload[key] = int(value)
            except (TypeError, ValueError, OverflowError):
                continue
    return append_execution_event(
        repository,
        event_type="OUTBID",
        identity=identity,
        event_key=f"{provider}:{bundle_hash}:{evidence_source}:{evidence_id}",
        payload=payload,
    )

@dataclass
class BundleResult:
    ok: bool
    result: Any = None
    error: Any = None
    latency_ms: float | None = None


class RelayClient:
    """Best-effort relay interface with optional endpoint quality telemetry.

    Works with:
    - MEV-protected RPCs that implement `eth_sendPrivateTransaction`
    - relays that implement Flashbots-like `eth_sendBundle` / `eth_callBundle`

    Telemetry is observational only; safe defaults keep the relay unused.
    """

    def __init__(
        self,
        rpc: JsonRpcClient,
        *,
        quality_store: EndpointQualityStore | None = None,
        event_journal: Any | None = None,
        event_identity: Dict[str, str] | None = None,
        chain_id: int = 0,
    ):
        self.rpc = rpc
        self.quality_store = quality_store
        self.event_journal = event_journal
        self.event_identity = dict(event_identity or {})
        self.chain_id = int(chain_id or 0)
        self.last_submission_evidence: Dict[str, Any] = {}

    def _observe(self, result: RpcResult) -> None:
        if self.quality_store is None:
            return
        latency_ms = float(result.latency_ms or 0.0)
        error_text = str(result.error or "").lower()
        self.quality_store.observe(
            lane="PRIVATE",
            endpoint=str(self.rpc.url),
            latency_ms=latency_ms,
            ok=bool(result.ok),
            timeout="timeout" in error_text,
            error=not bool(result.ok) and "timeout" not in error_text,
            relay=True,
        )

    def _record_submission(
        self,
        *,
        result: RpcResult,
        method: str,
        submission_kind: str,
        max_block: int | None = None,
    ) -> None:
        provider = provider_key(getattr(self.rpc, "url", ""))
        submission_id = submission_identity(result.result) if result.ok else ""
        evidence: Dict[str, Any] = {
            "accepted": bool(result.ok),
            "provider": provider,
            "provider_method": method,
            "submission_kind": submission_kind,
            "submission_id": submission_id,
            "recorded": False,
        }
        if max_block is not None:
            evidence["max_block_number"] = int(max_block)
        if not result.ok:
            self.last_submission_evidence = evidence
            return
        if not submission_id:
            evidence["reason_code"] = "relay_submission_identity_missing"
            self.last_submission_evidence = evidence
            return
        if self.event_journal is None:
            evidence["reason_code"] = "execution_event_journal_unavailable"
            self.last_submission_evidence = evidence
            return
        try:
            event = record_submission_accepted(
                self.event_journal,
                identity=self.event_identity,
                provider=provider,
                method=method,
                submission_id=submission_id,
                submission_kind=submission_kind,
                chain_id=self.chain_id,
                latency_ms=result.latency_ms,
                max_block_number=max_block,
            )
        except (AttributeError, KeyError, OSError, RuntimeError, TypeError, ValueError) as exc:
            evidence["reason_code"] = "execution_event_persistence_failed"
            evidence["error_type"] = type(exc).__name__
        else:
            evidence["recorded"] = True
            evidence["event_sequence"] = int(event.get("sequence") or 0)
            evidence["event_id"] = str(event.get("event_id") or "")
        self.last_submission_evidence = evidence

    def record_builder_trace(self, trace: Dict[str, Any]) -> bool:
        """Persist only explicit provider evidence; absence of inclusion is never OUTBID."""
        if self.event_journal is None or self.chain_id < 1:
            return False
        try:
            event = record_explicit_outbid(
                self.event_journal,
                identity=self.event_identity,
                provider=provider_key(getattr(self.rpc, "url", "")),
                trace=dict(trace or {}),
                chain_id=self.chain_id,
            )
        except (AttributeError, KeyError, OSError, RuntimeError, TypeError, ValueError):
            return False
        return event is not None

    async def send_private_transaction(
        self, raw_tx_hex: str, *, max_block: Optional[int] = None
    ) -> RpcResult:
        result = await self.rpc.send_private_tx(raw_tx_hex, max_block_number=max_block)
        self._observe(result)
        self._record_submission(
            result=result,
            method="eth_sendPrivateTransaction",
            submission_kind="private_transaction",
            max_block=max_block,
        )
        return result

    async def call_bundle(self, bundle: Dict[str, Any]) -> BundleResult:
        r = await self.rpc.call("eth_callBundle", [bundle])
        self._observe(r)
        if not r.ok:
            return BundleResult(False, error=r.error, latency_ms=r.latency_ms)
        return BundleResult(True, result=r.result, latency_ms=r.latency_ms)

    async def send_bundle(self, bundle: Dict[str, Any]) -> BundleResult:
        r = await self.rpc.call("eth_sendBundle", [bundle])
        self._observe(r)
        if r.ok and isinstance(r.result, dict):
            self.record_builder_trace(r.result)
        self._record_submission(
            result=r,
            method="eth_sendBundle",
            submission_kind="bundle",
        )
        if not r.ok:
            return BundleResult(False, error=r.error, latency_ms=r.latency_ms)
        return BundleResult(True, result=r.result, latency_ms=r.latency_ms)
