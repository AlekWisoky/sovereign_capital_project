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

SENSITIVE_PAYLOAD_KEYS = frozenset(
    key.replace("_", "")
    for key in {
        "private_key",
        "mnemonic",
        "seed_phrase",
        "password",
        "secret",
        "api_key",
        "access_token",
        "refresh_token",
        "auth_token",
        "authorization",
        "bearer_token",
        "webhook_secret",
        "signature",
        "signed_transaction",
        "signed_tx",
        "raw_transaction",
        "raw_tx",
        "calldata",
    }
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
        chain_id: int,
        max_events_per_chain: int = 100_000,
    ) -> None:
        self.db = db
        self.chain = str(chain or "").strip()
        if not self.chain:
            raise ValueError("execution_event_chain_required")
        self.chain_id = int(chain_id or 0)
        if self.chain_id < 1:
            raise ValueError("execution_event_chain_id_required")
        self.max_events_per_chain = int(max_events_per_chain)
        if self.max_events_per_chain < 1:
            raise ValueError("execution_event_retention_must_be_positive")
        self._ensure()

    def _ensure(self) -> None:
        with self.db.connect() as conn:
            has_dedupe = self._table_exists(conn, "execution_event_dedupe")
            self._create_journal_tables(conn)
            self._create_journal_indexes(conn)
            self._create_dedupe_table(conn)
            self._ensure_chain_id_columns(conn)
            self._bind_chain_id(conn)
            if not has_dedupe:
                self._backfill_dedupe(conn)
            self._reconcile_sequence_counters(conn)
            self._prune_existing_events(conn)

    def _reconcile_sequence_counters(self, conn: Any) -> None:
        conn.execute(
            """
            INSERT INTO execution_event_sequences(chain, last_sequence)
            SELECT chain, MAX(sequence)
            FROM execution_event_journal
            WHERE 1
            GROUP BY chain
            ON CONFLICT(chain) DO UPDATE SET
                last_sequence=MAX(
                    execution_event_sequences.last_sequence,
                    excluded.last_sequence
                )
            """
        )

    def _prune_existing_events(self, conn: Any) -> None:
        row = conn.execute(
            "SELECT last_sequence FROM execution_event_sequences WHERE chain=?",
            (self.chain,),
        ).fetchone()
        if row is None:
            return
        prune_through = int(row["last_sequence"]) - self.max_events_per_chain
        if prune_through > 0:
            conn.execute(
                "DELETE FROM execution_event_journal WHERE chain=? AND sequence<=?",
                (self.chain, prune_through),
            )

    @staticmethod
    def _table_exists(conn: Any, table_name: str) -> bool:
        return conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
            (table_name,),
        ).fetchone() is not None

    @staticmethod
    def _create_journal_tables(conn: Any) -> None:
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
                chain_id INTEGER NOT NULL DEFAULT 0,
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

    @staticmethod
    def _create_journal_indexes(conn: Any) -> None:
        indexes = (
            ("sequence", "sequence"),
            ("decision", "decision_id"),
            ("execution", "execution_id"),
            ("receipt", "receipt_id"),
            ("sizing", "sizing_id"),
            ("route", "route_id"),
        )
        for name, column in indexes:
            conn.execute(
                f"CREATE INDEX IF NOT EXISTS idx_execution_events_chain_{name} "
                f"ON execution_event_journal(chain, {column}, sequence)"
            )

    @staticmethod
    def _create_dedupe_table(conn: Any) -> None:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS execution_event_dedupe (
                chain TEXT NOT NULL,
                chain_id INTEGER NOT NULL DEFAULT 0,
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

    def _ensure_chain_id_columns(self, conn: Any) -> None:
        for table_name in ("execution_event_journal", "execution_event_dedupe"):
            columns = {
                str(row["name"])
                for row in conn.execute(f"PRAGMA table_info({table_name})").fetchall()
            }
            if "chain_id" not in columns:
                conn.execute(
                    f"ALTER TABLE {table_name} "
                    "ADD COLUMN chain_id INTEGER NOT NULL DEFAULT 0"
                )

    def _bind_chain_id(self, conn: Any) -> None:
        for table_name in ("execution_event_journal", "execution_event_dedupe"):
            conflicting = conn.execute(
                f"SELECT chain_id FROM {table_name} "
                "WHERE chain=? AND chain_id NOT IN (0, ?) LIMIT 1",
                (self.chain, self.chain_id),
            ).fetchone()
            if conflicting is not None:
                raise ValueError("execution_event_chain_id_mismatch")
            conn.execute(
                f"UPDATE {table_name} SET chain_id=? WHERE chain=? AND chain_id=0",
                (self.chain_id, self.chain),
            )

    def _backfill_dedupe(self, conn: Any) -> None:
        rows = conn.execute("SELECT * FROM execution_event_journal").fetchall()
        for raw_row in rows:
            row = dict(raw_row)
            record = dict(row)
            record["immutable_sha256"] = self._fingerprint(row)
            self._insert_legacy_dedupe_row(conn, record)

    def _insert_dedupe_row(
        self, conn: Any, event: Mapping[str, Any]
    ) -> None:
        self._execute_dedupe_insert(conn, event, "INSERT")

    def _insert_legacy_dedupe_row(
        self, conn: Any, event: Mapping[str, Any]
    ) -> None:
        self._execute_dedupe_insert(conn, event, "INSERT OR IGNORE")

    @staticmethod
    def _execute_dedupe_insert(
        conn: Any, event: Mapping[str, Any], statement: str
    ) -> None:
        conn.execute(
            f"""
            {statement} INTO execution_event_dedupe(
                chain, chain_id, event_id, sequence, event_type, occurred_ts_ms,
                recorded_ts_ms, decision_id, sizing_id, execution_id,
                receipt_id, route_id, immutable_sha256
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                event["chain"],
                int(event["chain_id"]),
                event["event_id"],
                int(event["sequence"]),
                event["event_type"],
                int(event["occurred_ts_ms"]),
                int(event["recorded_ts_ms"]),
                *(str(event.get(field) or "") for field in IDENTITY_FIELDS),
                event["immutable_sha256"],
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
        ExecutionEventJournalRepository._validate_payload_mapping(payload)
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

    @classmethod
    def _validate_payload_mapping(cls, payload: Mapping[str, Any]) -> None:
        for key, value in payload.items():
            normalized_key = (
                str(key).strip().lower().replace("-", "").replace("_", "")
            )
            if normalized_key in SENSITIVE_PAYLOAD_KEYS:
                raise ValueError("execution_event_payload_contains_sensitive_field")
            cls._validate_payload_value(value)

    @classmethod
    def _validate_payload_value(cls, value: Any) -> None:
        if isinstance(value, Mapping):
            cls._validate_payload_mapping(value)
        elif isinstance(value, (list, tuple)):
            for item in value:
                cls._validate_payload_value(item)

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
            "chain_id": int(row["chain_id"] or 0),
            "sequence": int(row["sequence"]),
            "event_id": str(row["event_id"]),
            "event_type": str(row["event_type"]),
            "occurred_ts_ms": int(row["occurred_ts_ms"]),
            "recorded_ts_ms": int(row["recorded_ts_ms"]),
            **{field: str(row[field] or "") for field in IDENTITY_FIELDS},
            "payload": payload,
        }

    def append_event(self, event: Mapping[str, Any]) -> Dict[str, Any]:
        normalized = self._normalize_event(event)
        recorded_ts_ms = int(time.time() * 1000)
        with self.db.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            duplicate = self._duplicate_event(conn, normalized)
            if duplicate is not None:
                return duplicate
            sequence = self._next_sequence(conn)
            self._insert_journal_event(
                conn, normalized, sequence=sequence, recorded_ts_ms=recorded_ts_ms
            )
            self._update_sequence(conn, sequence)
            dedupe_record = normalized | {
                "chain": self.chain,
                "chain_id": self.chain_id,
                "sequence": sequence,
                "recorded_ts_ms": recorded_ts_ms,
            }
            self._insert_dedupe_row(conn, dedupe_record)
            self._prune_journal(conn, sequence)
            row = conn.execute(
                "SELECT * FROM execution_event_journal WHERE chain=? AND sequence=?",
                (self.chain, sequence),
            ).fetchone()
            if row is None:
                raise RuntimeError("execution_event_insert_not_visible")
            return self._row_to_event(row) | {"created": True}

    def _duplicate_event(
        self, conn: Any, normalized: Mapping[str, Any]
    ) -> Dict[str, Any] | None:
        existing = conn.execute(
            "SELECT * FROM execution_event_dedupe WHERE chain=? AND event_id=?",
            (self.chain, normalized["event_id"]),
        ).fetchone()
        if existing is None:
            return None
        if str(existing["immutable_sha256"]) != normalized["immutable_sha256"]:
            raise ExecutionEventConflict("execution_event_id_payload_conflict")
        retained = conn.execute(
            "SELECT * FROM execution_event_journal WHERE chain=? AND event_id=?",
            (self.chain, normalized["event_id"]),
        ).fetchone()
        if retained is not None:
            return self._row_to_event(retained) | {"created": False}
        return self._expired_duplicate(existing)

    def _expired_duplicate(self, existing: Mapping[str, Any]) -> Dict[str, Any]:
        return {
            "chain": self.chain,
            "chain_id": int(existing["chain_id"] or self.chain_id),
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

    def _next_sequence(self, conn: Any) -> int:
        row = conn.execute(
            "SELECT last_sequence FROM execution_event_sequences WHERE chain=?",
            (self.chain,),
        ).fetchone()
        return int(row["last_sequence"]) + 1 if row else 1

    def _insert_journal_event(
        self,
        conn: Any,
        event: Mapping[str, Any],
        *,
        sequence: int,
        recorded_ts_ms: int,
    ) -> None:
        conn.execute(
            """
            INSERT INTO execution_event_journal(
                chain, chain_id, sequence, event_id, event_type, occurred_ts_ms,
                recorded_ts_ms, decision_id, sizing_id, execution_id,
                receipt_id, route_id, payload_json
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                self.chain,
                self.chain_id,
                sequence,
                event["event_id"],
                event["event_type"],
                event["occurred_ts_ms"],
                recorded_ts_ms,
                *(event[field] for field in IDENTITY_FIELDS),
                event["payload_json"],
            ),
        )

    def _update_sequence(self, conn: Any, sequence: int) -> None:
        conn.execute(
            """
            INSERT INTO execution_event_sequences(chain, last_sequence)
            VALUES(?,?)
            ON CONFLICT(chain) DO UPDATE SET last_sequence=excluded.last_sequence
            """,
            (self.chain, sequence),
        )

    def _prune_journal(self, conn: Any, sequence: int) -> None:
        prune_through = sequence - self.max_events_per_chain
        if prune_through > 0:
            conn.execute(
                "DELETE FROM execution_event_journal WHERE chain=? AND sequence<=?",
                (self.chain, prune_through),
            )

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
        payload = self._parse_cursor_payload(cursor)
        return self._validate_cursor_payload(payload)

    @staticmethod
    def _parse_cursor_payload(cursor: str) -> Dict[str, Any]:
        try:
            padded = cursor + ("=" * (-len(cursor) % 4))
            raw = base64.b64decode(padded.encode("ascii"), altchars=b"-_", validate=True)
            payload = json.loads(raw.decode("utf-8"))
        except (KeyError, TypeError, ValueError, UnicodeDecodeError) as exc:
            raise ExecutionEventCursorError("execution_event_cursor_invalid") from exc
        if not isinstance(payload, dict):
            raise ExecutionEventCursorError("execution_event_cursor_invalid")
        return payload

    def _validate_cursor_payload(self, payload: Mapping[str, Any]) -> int:
        if payload.get("v") != 1:
            raise ExecutionEventCursorError("execution_event_cursor_version_mismatch")
        if payload.get("chain") != self.chain:
            raise ExecutionEventCursorError("execution_event_cursor_chain_mismatch")
        return self._cursor_sequence(payload)

    @staticmethod
    def _cursor_sequence(payload: Mapping[str, Any]) -> int:
        try:
            sequence = int(payload["sequence"])
        except (KeyError, TypeError, ValueError, OverflowError) as exc:
            raise ExecutionEventCursorError("execution_event_cursor_invalid") from exc
        if sequence < 0:
            raise ExecutionEventCursorError("execution_event_cursor_invalid")
        return sequence

    def read_page(
        self,
        *,
        cursor: str | None = None,
        limit: int = 100,
        identity_filters: Mapping[str, str] | None = None,
    ) -> Dict[str, Any]:
        page_limit = max(1, min(int(limit), MAX_PAGE_SIZE))
        after_sequence = self._decode_cursor(cursor)
        filters = self._normalize_filters(identity_filters)
        with self.db.connect() as conn:
            oldest, newest = self._event_bounds(conn)
            rows = self._query_event_page(
                conn,
                after_sequence=after_sequence,
                limit=page_limit,
                filters=filters,
            )
        has_more = len(rows) > page_limit
        events = [self._row_to_event(row) for row in rows[:page_limit]]
        next_sequence = events[-1]["sequence"] if events else after_sequence
        return {
            "events": events,
            "next_cursor": self._encode_cursor(next_sequence),
            "has_more": has_more,
            "cursor_expired": self._cursor_expired(oldest, after_sequence),
            "requested_after_sequence": after_sequence,
            "oldest_available_sequence": oldest,
            "latest_sequence": newest,
            "limit": page_limit,
        }

    def _normalize_filters(
        self,
        identity_filters: Mapping[str, Any] | None,
    ) -> Dict[str, str]:
        if identity_filters is None:
            return {}
        if not isinstance(identity_filters, Mapping):
            raise ValueError("execution_event_identity_filters_invalid")
        filters: Dict[str, str] = {}
        for field in IDENTITY_FIELDS:
            value = identity_filters.get(field)
            if value is None:
                continue
            normalized = self._identity(value, field)
            if normalized:
                filters[field] = normalized
        return filters

    def _event_bounds(self, conn: Any) -> tuple[int | None, int]:
        row = conn.execute(
            """
            SELECT MIN(sequence) AS oldest, MAX(sequence) AS newest
            FROM execution_event_journal WHERE chain=?
            """,
            (self.chain,),
        ).fetchone()
        oldest = int(row["oldest"]) if row and row["oldest"] is not None else None
        newest = int(row["newest"]) if row and row["newest"] is not None else 0
        return oldest, newest

    def _query_event_page(
        self,
        conn: Any,
        *,
        after_sequence: int,
        limit: int,
        filters: Mapping[str, str],
    ) -> list[Any]:
        clauses = ["chain=?", "sequence>?"]
        params: list[Any] = [self.chain, after_sequence]
        for field, value in filters.items():
            clauses.append(f"{field}=?")
            params.append(value)
        params.append(limit + 1)
        return conn.execute(
            "SELECT * FROM execution_event_journal WHERE "
            + " AND ".join(clauses)
            + " ORDER BY sequence ASC LIMIT ?",
            tuple(params),
        ).fetchall()

    @staticmethod
    def _cursor_expired(oldest: int | None, after_sequence: int) -> bool:
        return oldest is not None and after_sequence < oldest - 1

    def latest_sequence(self) -> int:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT last_sequence FROM execution_event_sequences WHERE chain=?",
                (self.chain,),
            ).fetchone()
        return int(row["last_sequence"]) if row else 0
