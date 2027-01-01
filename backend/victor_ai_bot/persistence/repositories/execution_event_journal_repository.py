from __future__ import annotations

import base64
import hashlib
import json
import time
from collections.abc import Mapping
from typing import Any, Dict

from ..db import PersistenceDB

MAX_PAGE_SIZE = 250
MAX_EVENT_PAYLOAD_BYTES = 131_072
EXECUTION_EVENT_TYPES = frozenset(
    {"SIM_PASS", "SENT", "LANDED", "OUTBID", "REVERTED"}
)
IDENTITY_FIELDS = (
    "decision_id",
    "sizing_id",
    "execution_id",
    "receipt_id",
    "route_id",
)


class ExecutionEventConflict(ValueError):
    """An event_id was reused for a different immutable event."""


class ExecutionEventCursorError(ValueError):
    """A replay cursor is malformed or belongs to another chain."""


class ExecutionEventJournalRepository:
    """Append-only, chain-scoped execution evidence with bounded replay.

    Producers must supply a stable event_id. Re-delivery of an identical event is
    idempotent; reusing an event_id for different evidence is rejected. Canonical
    lifecycle identities are stored in separate columns and are never substituted
    for one another.
    """

    def __init__(
        self,
        db: PersistenceDB,
        *,
        chain: str,
        max_events_per_chain: int = 100_000,
    ) -> None:
        self.db = db
        self.chain = str(chain or "").strip()
        if not self.chain:
            raise ValueError("execution_event_chain_required")
        self.max_events_per_chain = int(max_events_per_chain)
        if self.max_events_per_chain < 1:
            raise ValueError("execution_event_retention_must_be_positive")
        self._ensure()

    def _ensure(self) -> None:
        with self.db.connect() as conn:
            dedupe_table_exists = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='execution_event_dedupe'"
            ).fetchone() is not None
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS execution_event_sequences (
                    chain TEXT PRIMARY KEY,
                    last_sequence INTEGER NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS execution_event_journal (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    chain TEXT NOT NULL,
                    sequence INTEGER NOT NULL,
                    event_id TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    occurred_ts_ms INTEGER NOT NULL,
                    recorded_ts_ms INTEGER NOT NULL,
                    decision_id TEXT NOT NULL DEFAULT '',
                    sizing_id TEXT NOT NULL DEFAULT '',
                    execution_id TEXT NOT NULL DEFAULT '',
                    receipt_id TEXT NOT NULL DEFAULT '',
                    route_id TEXT NOT NULL DEFAULT '',
                    payload_json TEXT NOT NULL,
                    UNIQUE(chain, sequence),
                    UNIQUE(chain, event_id)
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_execution_events_chain_sequence "
                "ON execution_event_journal(chain, sequence)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_execution_events_chain_decision "
                "ON execution_event_journal(chain, decision_id, sequence)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_execution_events_chain_execution "
                "ON execution_event_journal(chain, execution_id, sequence)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_execution_events_chain_receipt "
                "ON execution_event_journal(chain, receipt_id, sequence)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_execution_events_chain_sizing "
                "ON execution_event_journal(chain, sizing_id, sequence)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_execution_events_chain_route "
                "ON execution_event_journal(chain, route_id, sequence)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS execution_event_dedupe (
                    chain TEXT NOT NULL,
                    event_id TEXT NOT NULL,
                    sequence INTEGER NOT NULL,
                    event_type TEXT NOT NULL,
                    occurred_ts_ms INTEGER NOT NULL,
                    recorded_ts_ms INTEGER NOT NULL,
                    decision_id TEXT NOT NULL DEFAULT '',
                    sizing_id TEXT NOT NULL DEFAULT '',
                    execution_id TEXT NOT NULL DEFAULT '',
                    receipt_id TEXT NOT NULL DEFAULT '',
                    route_id TEXT NOT NULL DEFAULT '',
                    immutable_sha256 TEXT NOT NULL,
                    PRIMARY KEY(chain, event_id),
                    UNIQUE(chain, sequence)
                )
                """
            )
            if not dedupe_table_exists:
                legacy_rows = conn.execute(
                    "SELECT * FROM execution_event_journal"
                ).fetchall()
                for legacy_row in legacy_rows:
                    legacy = dict(legacy_row)
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO execution_event_dedupe(
                            chain, event_id, sequence, event_type, occurred_ts_ms,
                            recorded_ts_ms, decision_id, sizing_id, execution_id,
                            receipt_id, route_id, immutable_sha256
                        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                        """,
                        (
                            legacy["chain"],
                            legacy["event_id"],
                            legacy["sequence"],
                            legacy["event_type"],
                            legacy["occurred_ts_ms"],
                            legacy["recorded_ts_ms"],
                            legacy["decision_id"],
                            legacy["sizing_id"],
                            legacy["execution_id"],
                            legacy["receipt_id"],
                            legacy["route_id"],
                            self._fingerprint(legacy),
                        ),
                    )

    @staticmethod
    def _identity(value: Any, field: str) -> str:
        normalized = str(value or "").strip()
        if len(normalized) > 256:
            raise ValueError(f"execution_event_{field}_too_long")
        return normalized

    @staticmethod
    def _event_payload(payload: Any) -> str:
        if payload is None:
            payload = {}
        if not isinstance(payload, Mapping):
            raise ValueError("execution_event_payload_must_be_mapping")
        try:
            encoded = json.dumps(
                dict(payload),
                ensure_ascii=False,
                allow_nan=False,
                sort_keys=True,
                separators=(",", ":"),
            )
        except (TypeError, ValueError) as exc:
            raise ValueError("execution_event_payload_not_json_safe") from exc
        if len(encoded.encode("utf-8")) > MAX_EVENT_PAYLOAD_BYTES:
            raise ValueError("execution_event_payload_too_large")
        return encoded

    @staticmethod
    def _normalized_event_id(event: Mapping[str, Any]) -> str:
        event_id = str(event.get("event_id") or "").strip()
        if not event_id or len(event_id) > 128:
            raise ValueError("execution_event_id_required_or_invalid")
        return event_id

    @staticmethod
    def _normalized_event_type(event: Mapping[str, Any]) -> str:
        event_type = str(event.get("event_type") or "").strip().upper()
        if event_type not in EXECUTION_EVENT_TYPES:
            raise ValueError("execution_event_type_unsupported")
        return event_type

    @staticmethod
    def _normalized_timestamp(event: Mapping[str, Any]) -> int:
        try:
            timestamp = int(event.get("occurred_ts_ms"))
        except (TypeError, ValueError, OverflowError) as exc:
            raise ValueError("execution_event_timestamp_invalid") from exc
        if timestamp < 0:
            raise ValueError("execution_event_timestamp_invalid")
        return timestamp

    @classmethod
    def _normalized_identities(cls, event: Mapping[str, Any]) -> Dict[str, str]:
        identities = {
            field: cls._identity(event.get(field), field) for field in IDENTITY_FIELDS
        }
        if not any(identities.values()):
            raise ValueError("execution_event_canonical_identity_required")
        return identities

    def _normalize_event(self, event: Mapping[str, Any]) -> Dict[str, Any]:
        normalized = {
            "event_id": self._normalized_event_id(event),
            "event_type": self._normalized_event_type(event),
            "occurred_ts_ms": self._normalized_timestamp(event),
            **self._normalized_identities(event),
            "payload_json": self._event_payload(event.get("payload")),
        }
        normalized["immutable_sha256"] = self._fingerprint(normalized)
        return normalized

    @staticmethod
    def _immutable_projection(row: Mapping[str, Any]) -> tuple[Any, ...]:
        return (
            str(row.get("event_type") or ""),
            int(row.get("occurred_ts_ms") or 0),
            *(str(row.get(field) or "") for field in IDENTITY_FIELDS),
            str(row.get("payload_json") or "{}"),
        )

    @classmethod
    def _fingerprint(cls, row: Mapping[str, Any]) -> str:
        projection = cls._immutable_projection(row)
        canonical = json.dumps(
            projection, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
        return hashlib.sha256(canonical).hexdigest()

    @staticmethod
    def _row_to_event(row: Mapping[str, Any]) -> Dict[str, Any]:
        try:
            payload = json.loads(str(row["payload_json"]))
        except (KeyError, TypeError, ValueError):
            payload = {}
        if not isinstance(payload, dict):
            payload = {}
        return {
            "chain": str(row["chain"]),
            "sequence": int(row["sequence"]),
            "event_id": str(row["event_id"]),
            "event_type": str(row["event_type"]),
            "occurred_ts_ms": int(row["occurred_ts_ms"]),
            "recorded_ts_ms": int(row["recorded_ts_ms"]),
            **{field: str(row[field] or "") for field in IDENTITY_FIELDS},
            "payload": payload,
        }

    def append_event(
        self,
        *,
        event_id: str,
        event_type: str,
        occurred_ts_ms: int,
        decision_id: str = "",
        sizing_id: str = "",
        execution_id: str = "",
        receipt_id: str = "",
        route_id: str = "",
        payload: Mapping[str, Any] | None = None,
    ) -> Dict[str, Any]:
        normalized = self._normalize_event(
            {
                "event_id": event_id,
                "event_type": event_type,
                "occurred_ts_ms": occurred_ts_ms,
                "decision_id": decision_id,
                "sizing_id": sizing_id,
                "execution_id": execution_id,
                "receipt_id": receipt_id,
                "route_id": route_id,
                "payload": payload,
            }
        )
        recorded_ts_ms = int(time.time() * 1000)

        # BEGIN IMMEDIATE serializes sequence allocation across writers. The event
        # row, sequence counter update, and retention trim commit as one transaction.
        with self.db.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            existing = conn.execute(
                "SELECT * FROM execution_event_dedupe WHERE chain=? AND event_id=?",
                (self.chain, normalized["event_id"]),
            ).fetchone()
            if existing is not None:
                if str(existing["immutable_sha256"]) != normalized["immutable_sha256"]:
                    raise ExecutionEventConflict("execution_event_id_payload_conflict")
                retained = conn.execute(
                    "SELECT * FROM execution_event_journal WHERE chain=? AND event_id=?",
                    (self.chain, normalized["event_id"]),
                ).fetchone()
                if retained is not None:
                    return self._row_to_event(retained) | {"created": False}
                return {
                    "chain": self.chain,
                    "sequence": int(existing["sequence"]),
                    "event_id": str(existing["event_id"]),
                    "event_type": str(existing["event_type"]),
                    "occurred_ts_ms": int(existing["occurred_ts_ms"]),
                    "recorded_ts_ms": int(existing["recorded_ts_ms"]),
                    **{field: str(existing[field] or "") for field in IDENTITY_FIELDS},
                    "payload": {},
                    "created": False,
                    "retained": False,
                }

            counter = conn.execute(
                "SELECT last_sequence FROM execution_event_sequences WHERE chain=?",
                (self.chain,),
            ).fetchone()
            sequence = int(counter["last_sequence"]) + 1 if counter else 1
            conn.execute(
                """
                INSERT INTO execution_event_journal(
                    chain, sequence, event_id, event_type, occurred_ts_ms,
                    recorded_ts_ms, decision_id, sizing_id, execution_id,
                    receipt_id, route_id, payload_json
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    self.chain,
                    sequence,
                    normalized["event_id"],
                    normalized["event_type"],
                    normalized["occurred_ts_ms"],
                    recorded_ts_ms,
                    normalized["decision_id"],
                    normalized["sizing_id"],
                    normalized["execution_id"],
                    normalized["receipt_id"],
                    normalized["route_id"],
                    normalized["payload_json"],
                ),
            )
            conn.execute(
                """
                INSERT INTO execution_event_sequences(chain, last_sequence)
                VALUES(?,?)
                ON CONFLICT(chain) DO UPDATE SET last_sequence=excluded.last_sequence
                """,
                (self.chain, sequence),
            )
            conn.execute(
                """
                INSERT INTO execution_event_dedupe(
                    chain, event_id, sequence, event_type, occurred_ts_ms,
                    recorded_ts_ms, decision_id, sizing_id, execution_id,
                    receipt_id, route_id, immutable_sha256
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    self.chain,
                    normalized["event_id"],
                    sequence,
                    normalized["event_type"],
                    normalized["occurred_ts_ms"],
                    recorded_ts_ms,
                    normalized["decision_id"],
                    normalized["sizing_id"],
                    normalized["execution_id"],
                    normalized["receipt_id"],
                    normalized["route_id"],
                    normalized["immutable_sha256"],
                ),
            )
            prune_through = sequence - self.max_events_per_chain
            if prune_through > 0:
                conn.execute(
                    "DELETE FROM execution_event_journal WHERE chain=? AND sequence<=?",
                    (self.chain, prune_through),
                )

            row = conn.execute(
                "SELECT * FROM execution_event_journal WHERE chain=? AND sequence=?",
                (self.chain, sequence),
            ).fetchone()
            if row is None:
                raise RuntimeError("execution_event_insert_not_visible")
            return self._row_to_event(row) | {"created": True}

    def _encode_cursor(self, sequence: int) -> str:
        raw = json.dumps(
            {"v": 1, "chain": self.chain, "sequence": int(sequence)},
            separators=(",", ":"),
            sort_keys=True,
        ).encode("utf-8")
        return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

    def _decode_cursor(self, cursor: str | None) -> int:
        if cursor is None or cursor == "":
            return 0
        try:
            padded = str(cursor) + ("=" * (-len(str(cursor)) % 4))
            raw = base64.b64decode(padded.encode("ascii"), altchars=b"-_", validate=True)
            payload = json.loads(raw.decode("utf-8"))
            sequence = int(payload["sequence"])
        except (KeyError, TypeError, ValueError, UnicodeDecodeError) as exc:
            raise ExecutionEventCursorError("execution_event_cursor_invalid") from exc
        if (
            not isinstance(payload, dict)
            or payload.get("v") != 1
            or payload.get("chain") != self.chain
            or sequence < 0
        ):
            raise ExecutionEventCursorError("execution_event_cursor_chain_or_version_mismatch")
        return sequence

    def read_page(
        self,
        *,
        cursor: str | None = None,
        limit: int = 100,
        decision_id: str = "",
        sizing_id: str = "",
        execution_id: str = "",
        receipt_id: str = "",
        route_id: str = "",
    ) -> Dict[str, Any]:
        page_limit = max(1, min(int(limit), MAX_PAGE_SIZE))
        after_sequence = self._decode_cursor(cursor)
        filters = {
            field: self._identity(value, field)
            for field, value in {
                "decision_id": decision_id,
                "sizing_id": sizing_id,
                "execution_id": execution_id,
                "receipt_id": receipt_id,
                "route_id": route_id,
            }.items()
            if str(value or "").strip()
        }

        with self.db.connect() as conn:
            bounds = conn.execute(
                """
                SELECT MIN(sequence) AS oldest, MAX(sequence) AS newest
                FROM execution_event_journal WHERE chain=?
                """,
                (self.chain,),
            ).fetchone()
            oldest = int(bounds["oldest"]) if bounds and bounds["oldest"] is not None else None
            newest = int(bounds["newest"]) if bounds and bounds["newest"] is not None else 0
            clauses = ["chain=?", "sequence>?"]
            params: list[Any] = [self.chain, after_sequence]
            for field, value in filters.items():
                clauses.append(f"{field}=?")
                params.append(value)
            params.append(page_limit + 1)
            rows = conn.execute(
                "SELECT * FROM execution_event_journal WHERE "
                + " AND ".join(clauses)
                + " ORDER BY sequence ASC LIMIT ?",
                tuple(params),
            ).fetchall()

        has_more = len(rows) > page_limit
        selected = rows[:page_limit]
        events = [self._row_to_event(row) for row in selected]
        next_sequence = events[-1]["sequence"] if events else after_sequence
        return {
            "events": events,
            "next_cursor": self._encode_cursor(next_sequence),
            "has_more": has_more,
            "cursor_expired": bool(oldest is not None and after_sequence < oldest - 1),
            "requested_after_sequence": after_sequence,
            "oldest_available_sequence": oldest,
            "latest_sequence": newest,
            "limit": page_limit,
        }

    def latest_sequence(self) -> int:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT last_sequence FROM execution_event_sequences WHERE chain=?",
                (self.chain,),
            ).fetchone()
        return int(row["last_sequence"]) if row else 0
