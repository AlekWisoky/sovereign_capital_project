from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, Optional

from ...rpc import JsonRpcClient, RpcResult
from ...execution_capture.endpoint_quality import EndpointQualityStore
from ...execution_event_producer import (
    provider_key,
    record_explicit_outbid,
    record_submission_accepted,
    submission_identity,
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
