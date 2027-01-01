from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import time
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any
from uuid import uuid4

from Crypto.Cipher import AES

from ..db import PersistenceDB

_MAX_ARTIFACT_BYTES = 524_288
_CALLDATA_PATTERN = re.compile(r"^0x(?:[0-9a-fA-F]{2})*$")
_IDENTITY_FIELDS = ("decision_id", "sizing_id", "execution_id", "route_id")


class ExecutionArtifactUnavailable(RuntimeError):
    """Encrypted execution artifact storage is not configured or readable."""


@dataclass(frozen=True)
class ExecutionArtifactInput:
    identity: Mapping[str, Any]
    calldata: str
    simulation_trace: Mapping[str, Any]
    block_number: int
    simulation_id: str


@dataclass(frozen=True)
class _ArtifactAad:
    artifact_ref: str
    chain: str
    chain_id: int
    identity: Mapping[str, str]
    calldata_sha256: str
    simulation_id: str
    block_number: int
    key_id: str


@dataclass(frozen=True)
class _EncryptedArtifactRecord:
    artifact_ref: str
    identity: Mapping[str, str]
    calldata_sha256: str
    simulation_id: str
    block_number: int
    nonce: bytes
    ciphertext: bytes
    auth_tag: bytes


class ExecutionArtifactRepository:
    """Identity-scoped AES-GCM encrypted calldata and simulation evidence.

    The opaque artifact reference is not an authorization token. Callers must
    supply exact canonical identity filters when reading an artifact.
    """

    def __init__(
        self,
        db: PersistenceDB,
        *,
        chain: str,
        chain_id: int,
        max_artifacts_per_chain: int = 5_000,
    ) -> None:
        self.db = db
        self.chain = str(chain or "").strip()
        self.chain_id = int(chain_id or 0)
        self.max_artifacts_per_chain = int(max_artifacts_per_chain)
        if not self.chain or self.chain_id < 1:
            raise ValueError("execution_artifact_chain_identity_required")
        if self.max_artifacts_per_chain < 1:
            raise ValueError("execution_artifact_retention_must_be_positive")
        self._key = self._load_key()
        self.key_id = hashlib.sha256(self._key).hexdigest()[:16] if self._key else ""
        self._ensure()

    @property
    def available(self) -> bool:
        return self._key is not None

    @staticmethod
    def _load_key() -> bytes | None:
        raw = os.environ.get("VICTOR_EXECUTION_ARTIFACT_KEY", "").strip()
        if not raw:
            return None
        try:
            if re.fullmatch(r"[0-9a-fA-F]{64}", raw):
                key = bytes.fromhex(raw)
            else:
                padded = raw + ("=" * (-len(raw) % 4))
                key = base64.urlsafe_b64decode(padded.encode("ascii"))
        except (ValueError, UnicodeEncodeError):
            return None
        return key if len(key) == 32 else None

    def _ensure(self) -> None:
        with self.db.connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS execution_artifacts (
                    artifact_ref TEXT PRIMARY KEY,
                    chain TEXT NOT NULL,
                    chain_id INTEGER NOT NULL,
                    decision_id TEXT NOT NULL DEFAULT '',
                    sizing_id TEXT NOT NULL DEFAULT '',
                    execution_id TEXT NOT NULL DEFAULT '',
                    route_id TEXT NOT NULL DEFAULT '',
                    calldata_sha256 TEXT NOT NULL,
                    simulation_id TEXT NOT NULL,
                    block_number INTEGER NOT NULL,
                    created_ts_ms INTEGER NOT NULL,
                    key_id TEXT NOT NULL,
                    nonce BLOB NOT NULL,
                    ciphertext BLOB NOT NULL,
                    auth_tag BLOB NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_execution_artifacts_identity "
                "ON execution_artifacts(chain, execution_id, decision_id)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_execution_artifacts_retention "
                "ON execution_artifacts(chain, created_ts_ms DESC)"
            )

    @staticmethod
    def _identity_value(identity: Mapping[str, Any], field: str) -> str:
        value = str(identity.get(field) or "").strip()
        if len(value) > 256:
            raise ValueError(f"execution_artifact_{field}_too_long")
        return value

    @staticmethod
    def _require_canonical_identity(identity: Mapping[str, str]) -> None:
        if not identity["decision_id"] or not identity["execution_id"]:
            raise ValueError("execution_artifact_canonical_identity_required")

    @classmethod
    def _normalize_identity(cls, identity: Mapping[str, Any]) -> dict[str, str]:
        if not isinstance(identity, Mapping):
            raise ValueError("execution_artifact_identity_invalid")
        normalized = {
            field: cls._identity_value(identity, field)
            for field in _IDENTITY_FIELDS
        }
        cls._require_canonical_identity(normalized)
        return normalized

    @staticmethod
    def _aad(context: _ArtifactAad) -> bytes:
        return json.dumps(
            {
                "artifact_ref": context.artifact_ref,
                "chain": context.chain,
                "chain_id": int(context.chain_id),
                **dict(context.identity),
                "calldata_sha256": context.calldata_sha256,
                "simulation_id": context.simulation_id,
                "block_number": int(context.block_number),
                "key_id": context.key_id,
                "version": 1,
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")

    @staticmethod
    def _serialize_payload(
        calldata: str, simulation_trace: Mapping[str, Any]
    ) -> tuple[str, str, bytes]:
        calldata_text = str(calldata or "").strip()
        if not _CALLDATA_PATTERN.fullmatch(calldata_text):
            raise ValueError("execution_artifact_calldata_invalid")
        if not isinstance(simulation_trace, Mapping):
            raise ValueError("execution_artifact_simulation_trace_invalid")
        calldata_digest = hashlib.sha256(bytes.fromhex(calldata_text[2:])).hexdigest()
        plaintext = json.dumps(
            {
                "calldata": calldata_text.lower(),
                "simulation_trace": dict(simulation_trace),
            },
            ensure_ascii=False,
            allow_nan=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        if len(plaintext) > _MAX_ARTIFACT_BYTES:
            raise ValueError("execution_artifact_payload_too_large")
        return calldata_text, calldata_digest, plaintext

    def _encrypt_payload(self, aad: bytes, plaintext: bytes) -> tuple[bytes, bytes, bytes]:
        nonce = secrets.token_bytes(12)
        cipher = AES.new(self._key, AES.MODE_GCM, nonce=nonce, mac_len=16)
        cipher.update(aad)
        ciphertext, auth_tag = cipher.encrypt_and_digest(plaintext)
        return nonce, ciphertext, auth_tag

    def _persist_encrypted_artifact(self, record: _EncryptedArtifactRecord) -> None:
        created_ts_ms = int(time.time() * 1000)
        with self.db.connect() as conn:
            conn.execute(
                """
                INSERT INTO execution_artifacts(
                    artifact_ref, chain, chain_id, decision_id, sizing_id,
                    execution_id, route_id, calldata_sha256, simulation_id,
                    block_number, created_ts_ms, key_id, nonce, ciphertext, auth_tag
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    record.artifact_ref,
                    self.chain,
                    self.chain_id,
                    record.identity["decision_id"],
                    record.identity["sizing_id"],
                    record.identity["execution_id"],
                    record.identity["route_id"],
                    record.calldata_sha256,
                    record.simulation_id,
                    record.block_number,
                    created_ts_ms,
                    self.key_id,
                    record.nonce,
                    record.ciphertext,
                    record.auth_tag,
                ),
            )
            conn.execute(
                """
                DELETE FROM execution_artifacts
                WHERE chain=? AND artifact_ref IN (
                    SELECT artifact_ref FROM execution_artifacts
                    WHERE chain=?
                    ORDER BY created_ts_ms DESC, rowid DESC
                    LIMIT -1 OFFSET ?
                )
                """,
                (self.chain, self.chain, self.max_artifacts_per_chain),
            )

    def _require_encryption_key(self) -> bytes:
        if self._key is None:
            raise ExecutionArtifactUnavailable("execution_artifact_encryption_key_unavailable")
        return self._key

    @staticmethod
    def _normalize_simulation_id(simulation_id: str) -> str:
        normalized = str(simulation_id or "").strip()
        if not normalized or len(normalized) > 128:
            raise ValueError("execution_artifact_simulation_id_required")
        return normalized

    @staticmethod
    def _normalize_block_number(block_number: int) -> int:
        normalized = int(block_number)
        if normalized < 0:
            raise ValueError("execution_artifact_block_number_invalid")
        return normalized

    def store_artifact(self, request: ExecutionArtifactInput) -> dict[str, str]:
        self._require_encryption_key()
        normalized_identity = self._normalize_identity(request.identity)
        simulation_key = self._normalize_simulation_id(request.simulation_id)
        block = self._normalize_block_number(request.block_number)
        _, calldata_digest, plaintext = self._serialize_payload(
            request.calldata, request.simulation_trace
        )
        artifact_ref = uuid4().hex
        aad = self._aad(
            _ArtifactAad(
                artifact_ref=artifact_ref,
                chain=self.chain,
                chain_id=self.chain_id,
                identity=normalized_identity,
                calldata_sha256=calldata_digest,
                simulation_id=simulation_key,
                block_number=block,
                key_id=self.key_id,
            )
        )
        nonce, ciphertext, auth_tag = self._encrypt_payload(aad, plaintext)
        self._persist_encrypted_artifact(
            _EncryptedArtifactRecord(
                artifact_ref=artifact_ref,
                identity=normalized_identity,
                calldata_sha256=calldata_digest,
                simulation_id=simulation_key,
                block_number=block,
                nonce=nonce,
                ciphertext=ciphertext,
                auth_tag=auth_tag,
            )
        )
        return {
            "artifact_ref": artifact_ref,
            "calldata_sha256": calldata_digest,
            "simulation_id": simulation_key,
        }

    @staticmethod
    def _normalize_filters(identity_filters: Mapping[str, Any]) -> dict[str, str]:
        if not isinstance(identity_filters, Mapping):
            raise ValueError("execution_artifact_identity_filters_invalid")
        filters = {
            field: str(identity_filters.get(field) or "").strip()
            for field in _IDENTITY_FIELDS
        }
        if not filters["decision_id"] or not filters["execution_id"]:
            raise ValueError("execution_artifact_canonical_identity_required")
        return filters

    def _fetch_row(self, artifact_ref: str):
        with self.db.connect() as conn:
            return conn.execute(
                "SELECT * FROM execution_artifacts WHERE artifact_ref=? AND chain=? AND chain_id=?",
                (artifact_ref, self.chain, self.chain_id),
            ).fetchone()

    @staticmethod
    def _matches_identity(row: Any, filters: Mapping[str, str]) -> bool:
        return all(
            not value or str(row[field] or "") == value
            for field, value in filters.items()
        )

    def _decrypt_payload(
        self,
        row: Any,
        *,
        artifact_ref: str,
        identity: Mapping[str, str],
    ) -> dict[str, Any]:
        if str(row["key_id"] or "") != self.key_id:
            raise ExecutionArtifactUnavailable("execution_artifact_key_version_unavailable")
        aad = self._aad(
            _ArtifactAad(
                artifact_ref=artifact_ref,
                chain=self.chain,
                chain_id=self.chain_id,
                identity=identity,
                calldata_sha256=str(row["calldata_sha256"]),
                simulation_id=str(row["simulation_id"]),
                block_number=int(row["block_number"]),
                key_id=self.key_id,
            )
        )
        try:
            cipher = AES.new(self._key, AES.MODE_GCM, nonce=bytes(row["nonce"]), mac_len=16)
            cipher.update(aad)
            plaintext = cipher.decrypt_and_verify(
                bytes(row["ciphertext"]), bytes(row["auth_tag"])
            )
            payload = json.loads(plaintext.decode("utf-8"))
        except (ValueError, TypeError, KeyError, UnicodeDecodeError) as exc:
            raise ExecutionArtifactUnavailable(
                "execution_artifact_integrity_check_failed"
            ) from exc
        if not isinstance(payload, dict):
            raise ExecutionArtifactUnavailable("execution_artifact_payload_invalid")
        return payload

    @staticmethod
    def _validated_artifact_payload(
        payload: Mapping[str, Any],
        *,
        expected_digest: str,
    ) -> tuple[str, dict[str, Any]]:
        calldata = str(payload.get("calldata") or "")
        if not _CALLDATA_PATTERN.fullmatch(calldata):
            raise ExecutionArtifactUnavailable("execution_artifact_calldata_invalid")
        actual_digest = hashlib.sha256(bytes.fromhex(calldata[2:])).hexdigest()
        if actual_digest != expected_digest:
            raise ExecutionArtifactUnavailable("execution_artifact_digest_mismatch")
        trace = payload.get("simulation_trace")
        if not isinstance(trace, dict):
            raise ExecutionArtifactUnavailable("execution_artifact_trace_invalid")
        return calldata, trace

    @staticmethod
    def _normalize_artifact_ref(artifact_ref: str) -> str | None:
        ref = str(artifact_ref or "").strip()
        return ref if re.fullmatch(r"[0-9a-f]{32}", ref) else None

    def _load_authorized_row(
        self,
        artifact_ref: str,
        filters: Mapping[str, str],
    ):
        row = self._fetch_row(artifact_ref)
        if row is None or not self._matches_identity(row, filters):
            return None
        return row

    def _materialize_artifact(self, row: Any, *, artifact_ref: str) -> dict[str, Any]:
        identity = {field: str(row[field] or "") for field in _IDENTITY_FIELDS}
        payload = self._decrypt_payload(row, artifact_ref=artifact_ref, identity=identity)
        calldata, trace = self._validated_artifact_payload(
            payload, expected_digest=str(row["calldata_sha256"])
        )
        return {
            "artifact_ref": artifact_ref,
            "chain": self.chain,
            "chain_id": self.chain_id,
            **identity,
            "calldata": calldata,
            "calldata_sha256": str(row["calldata_sha256"]),
            "simulation_id": str(row["simulation_id"]),
            "block_number": int(row["block_number"]),
            "created_ts_ms": int(row["created_ts_ms"]),
            "simulation_trace": trace,
        }

    def get_artifact(
        self,
        artifact_ref: str,
        *,
        identity_filters: Mapping[str, Any],
    ) -> dict[str, Any] | None:
        self._require_encryption_key()
        filters = self._normalize_filters(identity_filters)
        ref = self._normalize_artifact_ref(artifact_ref)
        if ref is None:
            return None
        row = self._load_authorized_row(ref, filters)
        if row is None:
            return None
        return self._materialize_artifact(row, artifact_ref=ref)
