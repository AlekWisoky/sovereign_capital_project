from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import sqlite3
from pathlib import Path

import pytest

from victor_ai_bot.persistence.db import PersistenceDB
from victor_ai_bot.persistence.repositories.execution_event_journal_repository import (
    ExecutionEventConflict,
    ExecutionEventCursorError,
    ExecutionEventJournalRepository,
)
from victor_ai_bot.persistence.repositories.execution_artifact_repository import (
    ExecutionArtifactInput,
    ExecutionArtifactRepository,
    ExecutionArtifactUnavailable,
)


def _repo(
    tmp_path: Path,
    *,
    chain: str = "base",
    chain_id: int = 8453,
    retention: int = 100,
):
    db = PersistenceDB(str(tmp_path / "state.sqlite3"))
    return ExecutionEventJournalRepository(
        db, chain=chain, chain_id=chain_id, max_events_per_chain=retention
    )


def _append(repo, event_id: str, **overrides):
    fields = {
        "event_id": event_id,
        "event_type": "SIM_PASS",
        "occurred_ts_ms": 1_700_000_000_000,
        "decision_id": "decision-1",
        "sizing_id": "sizing-1",
        "execution_id": "execution-1",
        "receipt_id": "",
        "route_id": "route-1",
        "payload": {"simulation_id": "sim-1", "deterministic": True},
    }
    fields.update(overrides)
    return repo.append_event(fields)


def test_append_preserves_canonical_identity_fields_without_aliasing(tmp_path: Path):
    repo = _repo(tmp_path)

    event = _append(
        repo,
        "event-1",
        decision_id="decision-A",
        sizing_id="sizing-B",
        execution_id="execution-C",
        receipt_id="receipt-D",
        route_id="route-E",
    )

    assert event["decision_id"] == "decision-A"
    assert event["sizing_id"] == "sizing-B"
    assert event["execution_id"] == "execution-C"
    assert event["receipt_id"] == "receipt-D"
    assert event["route_id"] == "route-E"
    assert event["chain_id"] == 8453
    assert len({event[name] for name in (
        "decision_id", "sizing_id", "execution_id", "receipt_id", "route_id"
    )}) == 5
    assert event["sequence"] == 1
    assert event["created"] is True


def test_duplicate_event_delivery_is_idempotent_and_does_not_consume_sequence(tmp_path: Path):
    repo = _repo(tmp_path)

    first = _append(repo, "event-1")
    duplicate = _append(repo, "event-1")

    assert first["sequence"] == duplicate["sequence"] == 1
    assert first["created"] is True
    assert duplicate["created"] is False
    assert repo.latest_sequence() == 1


def test_reusing_event_id_for_different_evidence_is_rejected(tmp_path: Path):
    repo = _repo(tmp_path)
    _append(repo, "event-1")

    with pytest.raises(ExecutionEventConflict):
        _append(repo, "event-1", payload={"simulation_id": "different"})

    assert repo.latest_sequence() == 1


def test_chain_scoped_sequences_and_event_ids_are_independent(tmp_path: Path):
    db = PersistenceDB(str(tmp_path / "state.sqlite3"))
    base = ExecutionEventJournalRepository(db, chain="base", chain_id=8453)
    mainnet = ExecutionEventJournalRepository(db, chain="ethereum", chain_id=1)

    base_event = _append(base, "same-event-id")
    ethereum_event = _append(mainnet, "same-event-id")

    assert base_event["sequence"] == ethereum_event["sequence"] == 1
    assert base_event["chain"] == "base"
    assert ethereum_event["chain"] == "ethereum"
    assert base_event["chain_id"] == 8453
    assert ethereum_event["chain_id"] == 1


def test_replay_cursor_pages_in_sequence_order_and_is_chain_bound(tmp_path: Path):
    repo = _repo(tmp_path)
    for idx in range(5):
        _append(repo, f"event-{idx}")

    first = repo.read_page(limit=2)
    second = repo.read_page(cursor=first["next_cursor"], limit=2)
    third = repo.read_page(cursor=second["next_cursor"], limit=2)

    assert [item["sequence"] for item in first["events"]] == [1, 2]
    assert [item["sequence"] for item in second["events"]] == [3, 4]
    assert [item["sequence"] for item in third["events"]] == [5]
    assert first["has_more"] is True
    assert second["has_more"] is True
    assert third["has_more"] is False

    other_chain = _repo(tmp_path, chain="optimism", chain_id=10)
    with pytest.raises(ExecutionEventCursorError):
        other_chain.read_page(cursor=first["next_cursor"])


def test_identity_filters_are_exact_and_do_not_fallback_between_ids(tmp_path: Path):
    repo = _repo(tmp_path)
    _append(
        repo,
        "event-1",
        decision_id="decision-1",
        execution_id="execution-1",
        receipt_id="receipt-1",
        route_id="route-1",
    )

    exact = repo.read_page(identity_filters={"decision_id": "decision-1", "execution_id": "execution-1"})
    mismatch = repo.read_page(identity_filters={"decision_id": "decision-1", "execution_id": "receipt-1"})
    by_receipt = repo.read_page(identity_filters={"receipt_id": "receipt-1"})

    assert len(exact["events"]) == 1
    assert mismatch["events"] == []
    assert len(by_receipt["events"]) == 1
    assert by_receipt["events"][0]["execution_id"] == "execution-1"


def test_retention_is_bounded_and_expired_cursor_is_reported(tmp_path: Path):
    repo = _repo(tmp_path, retention=2)
    for idx in range(3):
        _append(repo, f"event-{idx}")

    page = repo.read_page(cursor=repo._encode_cursor(0), limit=10)

    assert [item["sequence"] for item in page["events"]] == [2, 3]
    assert page["cursor_expired"] is True
    assert page["oldest_available_sequence"] == 2
    assert repo.latest_sequence() == 3


def test_failed_persistence_rolls_back_event_and_sequence_allocation(tmp_path: Path):
    repo = _repo(tmp_path)
    with repo.db.connect() as conn:
        conn.execute(
            """
            CREATE TRIGGER reject_execution_event
            BEFORE INSERT ON execution_event_journal
            BEGIN
                SELECT RAISE(ABORT, 'injected persistence failure');
            END
            """
        )

    with pytest.raises(sqlite3.IntegrityError, match="injected persistence failure"):
        _append(repo, "event-failed")

    with repo.db.connect() as conn:
        conn.execute("DROP TRIGGER reject_execution_event")

    event = _append(repo, "event-after-failure")
    assert event["sequence"] == 1
    assert repo.latest_sequence() == 1
    assert repo.read_page()["events"] == [
        {key: value for key, value in event.items() if key != "created"}
    ]


def test_concurrent_appends_allocate_a_gap_free_ordered_sequence(tmp_path: Path):
    repo = _repo(tmp_path)

    def write(index: int):
        return _append(repo, f"event-{index}")

    with ThreadPoolExecutor(max_workers=8) as pool:
        events = list(pool.map(write, range(24)))

    assert sorted(event["sequence"] for event in events) == list(range(1, 25))
    replayed = repo.read_page(limit=100)["events"]
    assert [event["sequence"] for event in replayed] == list(range(1, 25))


def test_invalid_event_type_and_missing_canonical_identity_fail_closed(tmp_path: Path):
    repo = _repo(tmp_path)

    with pytest.raises(ValueError, match="event_type_unsupported"):
        _append(repo, "bad-type", event_type="SUBMITTED")

    with pytest.raises(ValueError, match="canonical_identity_required"):
        _append(
            repo,
            "no-identity",
            decision_id="",
            sizing_id="",
            execution_id="",
            receipt_id="",
            route_id="",
        )

    assert repo.latest_sequence() == 0



def test_idempotency_tombstone_survives_event_retention(tmp_path: Path):
    repo = _repo(tmp_path, retention=1)
    original = _append(repo, "event-expired")
    newest = _append(repo, "event-retained")

    assert original["sequence"] == 1
    assert newest["sequence"] == 2
    assert [item["event_id"] for item in repo.read_page()["events"]] == ["event-retained"]

    duplicate = _append(repo, "event-expired")
    assert duplicate["created"] is False
    assert duplicate["retained"] is False
    assert duplicate["sequence"] == 1
    assert repo.latest_sequence() == 2

    with pytest.raises(ExecutionEventConflict):
        _append(repo, "event-expired", payload={"simulation_id": "different"})

    with repo.db.connect() as conn:
        retained_count = conn.execute(
            "SELECT COUNT(*) AS count FROM execution_event_journal WHERE chain=?",
            ("base",),
        ).fetchone()["count"]
        tombstone_count = conn.execute(
            "SELECT COUNT(*) AS count FROM execution_event_dedupe WHERE chain=?",
            ("base",),
        ).fetchone()["count"]

    assert retained_count == 1
    assert tombstone_count == 2


def test_dedupe_tombstones_backfill_for_existing_journal_rows(tmp_path: Path):
    repo = _repo(tmp_path)
    original = _append(repo, "event-before-schema-upgrade")

    with repo.db.connect() as conn:
        conn.execute("DROP TABLE execution_event_dedupe")

    upgraded = ExecutionEventJournalRepository(
        repo.db, chain="base", chain_id=8453, max_events_per_chain=100
    )
    duplicate = _append(upgraded, "event-before-schema-upgrade")

    assert duplicate["created"] is False
    assert duplicate["sequence"] == original["sequence"] == 1
    assert upgraded.latest_sequence() == 1



def test_sequence_counter_reconciles_from_existing_journal_rows(tmp_path: Path):
    repo = _repo(tmp_path)
    first = _append(repo, "existing-event")

    with repo.db.connect() as conn:
        conn.execute("DROP TABLE execution_event_sequences")

    recovered = ExecutionEventJournalRepository(repo.db, chain="base", chain_id=8453)
    next_event = _append(recovered, "after-counter-recovery")

    assert first["sequence"] == 1
    assert next_event["sequence"] == 2
    assert recovered.latest_sequence() == 2


def test_startup_applies_reduced_retention_without_waiting_for_an_append(tmp_path: Path):
    repo = _repo(tmp_path, retention=10)
    for index in range(5):
        _append(repo, f"event-{index}")

    bounded = ExecutionEventJournalRepository(
        repo.db, chain="base", chain_id=8453, max_events_per_chain=2
    )
    page = bounded.read_page(cursor=bounded._encode_cursor(0), limit=10)

    assert [item["sequence"] for item in page["events"]] == [4, 5]
    assert page["cursor_expired"] is True
    assert bounded.latest_sequence() == 5

    with bounded.db.connect() as conn:
        journal_count = conn.execute(
            "SELECT COUNT(*) AS count FROM execution_event_journal WHERE chain=?",
            ("base",),
        ).fetchone()["count"]
        dedupe_count = conn.execute(
            "SELECT COUNT(*) AS count FROM execution_event_dedupe WHERE chain=?",
            ("base",),
        ).fetchone()["count"]

    assert journal_count == 2
    assert dedupe_count == 5



@pytest.mark.parametrize(
    "payload",
    [
        {"privateKey": "not-for-storage"},
        {"nested": {"rawTx": "0xdeadbeef"}},
        {"items": [{"signature": "secret-material"}]},
        {"calldata": "0x1234"},
    ],
)
def test_payload_rejects_sensitive_and_raw_transaction_fields(tmp_path: Path, payload):
    repo = _repo(tmp_path)

    with pytest.raises(ValueError, match="payload_contains_sensitive_field"):
        _append(repo, "sensitive-event", payload=payload)

    assert repo.latest_sequence() == 0



def test_chain_id_is_migrated_and_bound_to_chain_partition(tmp_path: Path):
    repo = _repo(tmp_path)
    original = _append(repo, "before-chain-id-migration")

    with repo.db.connect() as conn:
        conn.execute("ALTER TABLE execution_event_journal DROP COLUMN chain_id")
        conn.execute("ALTER TABLE execution_event_dedupe DROP COLUMN chain_id")

    migrated = ExecutionEventJournalRepository(
        repo.db, chain="base", chain_id=8453
    )
    duplicate = _append(migrated, "before-chain-id-migration")

    assert duplicate["created"] is False
    assert duplicate["sequence"] == original["sequence"] == 1
    assert migrated.read_page()["events"][0]["chain_id"] == 8453

    with pytest.raises(ValueError, match="chain_id_mismatch"):
        ExecutionEventJournalRepository(repo.db, chain="base", chain_id=1)


def test_execution_artifact_repository_encrypts_payload_and_enforces_identity(tmp_path, monkeypatch):
    monkeypatch.setenv("VICTOR_EXECUTION_ARTIFACT_KEY", "ab" * 32)
    db = PersistenceDB(str(tmp_path / "artifact-state.sqlite3"))
    repository = ExecutionArtifactRepository(db, chain="base", chain_id=8453)
    identity = {
        "decision_id": "decision-1",
        "sizing_id": "sizing-1",
        "execution_id": "execution-1",
        "route_id": "route-1",
    }
    trace = {
        "trace_kind": "eth_call",
        "calls": [
            {
                "method": "eth_call",
                "block_tag": "0x123",
                "to": "0x" + ("1" * 40),
                "from": "0x" + ("2" * 40),
                "calldata": "0x1234",
                "return_data": "0xabcd",
                "ok": True,
            }
        ],
    }

    stored = repository.store_artifact(
        ExecutionArtifactInput(
            identity=identity,
            calldata="0x1234",
            simulation_trace=trace,
            block_number=291,
            simulation_id="sim-291",
        )
    )

    assert repository.available is True
    assert len(stored["artifact_ref"]) == 32
    with db.connect() as conn:
        row = conn.execute(
            "SELECT ciphertext, nonce, auth_tag FROM execution_artifacts WHERE artifact_ref=?",
            (stored["artifact_ref"],),
        ).fetchone()
    ciphertext = bytes(row["ciphertext"])
    assert b"0x1234" not in ciphertext
    assert b"return_data" not in ciphertext

    artifact = repository.get_artifact(
        stored["artifact_ref"],
        identity_filters={
            "decision_id": "decision-1",
            "execution_id": "execution-1",
            "sizing_id": "sizing-1",
            "route_id": "route-1",
        },
    )
    assert artifact["calldata"] == "0x1234"
    assert artifact["calldata_sha256"] == stored["calldata_sha256"]
    assert artifact["simulation_trace"] == trace
    assert repository.get_artifact(
        stored["artifact_ref"],
        identity_filters={
            "decision_id": "decision-1",
            "execution_id": "other-execution",
        },
    ) is None


def test_execution_artifact_repository_fails_closed_without_encryption_key(tmp_path, monkeypatch):
    monkeypatch.delenv("VICTOR_EXECUTION_ARTIFACT_KEY", raising=False)
    repository = ExecutionArtifactRepository(
        PersistenceDB(str(tmp_path / "artifact-state.sqlite3")),
        chain="base",
        chain_id=8453,
    )
    assert repository.available is False
    with pytest.raises(ExecutionArtifactUnavailable):
        repository.store_artifact(
            ExecutionArtifactInput(
                identity={
                    "decision_id": "decision-1",
                    "execution_id": "execution-1",
                },
                calldata="0x1234",
                simulation_trace={"calls": []},
                block_number=1,
                simulation_id="sim-1",
            )
        )


def test_execution_artifact_repository_retains_only_newest_chain_artifacts(tmp_path, monkeypatch):
    monkeypatch.setenv("VICTOR_EXECUTION_ARTIFACT_KEY", "cd" * 32)
    repository = ExecutionArtifactRepository(
        PersistenceDB(str(tmp_path / "artifact-retention.sqlite3")),
        chain="base",
        chain_id=8453,
        max_artifacts_per_chain=2,
    )
    identity = {"decision_id": "decision-1", "execution_id": "execution-1"}
    refs = []
    for index in range(3):
        stored = repository.store_artifact(
            ExecutionArtifactInput(
                identity=identity,
                calldata="0x1234",
                simulation_trace={"calls": [{"block_tag": hex(index + 1)}]},
                block_number=index + 1,
                simulation_id=f"sim-{index + 1}",
            )
        )
        refs.append(stored["artifact_ref"])

    filters = {"decision_id": "decision-1", "execution_id": "execution-1"}
    assert repository.get_artifact(refs[0], identity_filters=filters) is None
    assert repository.get_artifact(refs[1], identity_filters=filters) is not None
    assert repository.get_artifact(refs[2], identity_filters=filters) is not None
