import importlib
import json

import pytest

from victor_ai_bot.execution_capture import endpoint_quality as mod
from victor_ai_bot.execution_capture.endpoint_quality import EndpointQualityStore, _safe_float, _safe_int
from victor_ai_bot.rpc import RpcResult


class ExplodingFloat:
    def __float__(self):
        raise RuntimeError('boom')


class ExplodingInt:
    def __int__(self):
        raise RuntimeError('boom')


def test_endpoint_quality_load_invalid_json_degrades_to_blank(tmp_path):
    path = tmp_path / 'execution_capture' / 'endpoint_quality_eth.json'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('{not-json', encoding='utf-8')
    store = EndpointQualityStore(data_dir=str(tmp_path), chain='eth')
    snap = store.snapshot()
    assert snap['lanes'] == {}
    assert snap['relays'] == {}
    assert isinstance(snap['updated_ts'], int)


def test_endpoint_quality_load_unexpected_json_bug_not_swallowed(tmp_path, monkeypatch):
    path = tmp_path / 'execution_capture' / 'endpoint_quality_eth.json'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('{}', encoding='utf-8')

    def _boom(*args, **kwargs):
        raise RuntimeError('unexpected-json-bug')

    monkeypatch.setattr(mod.json, 'load', _boom)
    with pytest.raises(RuntimeError, match='unexpected-json-bug'):
        EndpointQualityStore(data_dir=str(tmp_path), chain='eth')


def test_endpoint_quality_safe_numeric_coercion_still_degrades_for_expected_values():
    assert _safe_float('bad', 1.5) == 1.5
    assert _safe_int('bad', 7) == 7


def test_endpoint_quality_safe_numeric_coercion_does_not_swallow_unexpected_bugs():
    with pytest.raises(RuntimeError, match='boom'):
        _safe_float(ExplodingFloat(), 1.0)
    with pytest.raises(RuntimeError, match='boom'):
        _safe_int(ExplodingInt(), 1)


@pytest.mark.asyncio
async def test_relay_client_records_success_latency_in_existing_quality_store(tmp_path):
    RelayClient = importlib.import_module('victor_ai_bot.aqe.mev.relay').RelayClient

    class _Rpc:
        url = 'https://relay.example'

        async def send_private_tx(self, raw_tx_hex, *, max_block_number=None):
            return RpcResult(True, result='0x' + ('a' * 64), latency_ms=42.0)

    store = EndpointQualityStore(data_dir=str(tmp_path), chain='eth')
    result = await RelayClient(_Rpc(), quality_store=store).send_private_transaction('0xabc')
    assert result.ok is True
    summary = store.summary(lane='PRIVATE', endpoint='https://relay.example', relay=True)
    assert summary['attempts'] == 1
    assert summary['success_rate'] == 1.0
    assert summary['latency_ms_ema'] == 42.0


@pytest.mark.asyncio
async def test_relay_client_records_failed_bundle_as_error(tmp_path):
    RelayClient = importlib.import_module('victor_ai_bot.aqe.mev.relay').RelayClient

    class _Rpc:
        url = 'https://relay.example'

        async def call(self, method, params):
            assert method == 'eth_sendBundle'
            return RpcResult(False, error={'message': 'relay rejected'}, latency_ms=90.0)

    store = EndpointQualityStore(data_dir=str(tmp_path), chain='eth')
    result = await RelayClient(_Rpc(), quality_store=store).send_bundle({'txs': ['0xabc']})
    assert result.ok is False
    assert result.latency_ms == 90.0
    summary = store.summary(lane='PRIVATE', endpoint='https://relay.example', relay=True)
    assert summary['attempts'] == 1
    assert summary['error_rate'] == 1.0


class _MemoryEventJournal:
    def __init__(self):
        self.events = []

    def append_event(self, event):
        for existing in self.events:
            if existing["event_id"] == event["event_id"]:
                return dict(existing, created=False)
        row = dict(event)
        row.update({
            "chain": "eth",
            "chain_id": 1,
            "sequence": len(self.events) + 1,
            "recorded_ts_ms": 1_700_000_000_001,
            "created": True,
        })
        self.events.append(row)
        return dict(row)

    def read_page(self, *, limit=100, **_kwargs):
        return {"events": list(self.events[:int(limit)])}


def _execution_event_repo(_tmp_path):
    return _MemoryEventJournal()


def _execution_event_identity():
    return {
        "decision_id": "decision-1",
        "sizing_id": "sizing-1",
        "execution_id": "execution-1",
        "receipt_id": "",
        "route_id": "route-1",
    }


@pytest.mark.asyncio
async def test_private_relay_acceptance_persists_provider_submission_identity(tmp_path):
    from victor_ai_bot.aqe.mev.relay import RelayClient

    submission_id = "0x" + ("a" * 64)

    class _Rpc:
        url = "https://relay.flashbots.net/?api_key=must-not-be-stored"

        async def send_private_tx(self, raw_tx_hex, *, max_block_number=None):
            return RpcResult(True, result=submission_id, latency_ms=37.5)

    journal = _execution_event_repo(tmp_path)
    client = RelayClient(
        _Rpc(),
        event_journal=journal,
        event_identity=_execution_event_identity(),
        chain_id=1,
    )
    result = await client.send_private_transaction("0xdeadbeef", max_block=123)

    assert result.ok is True
    assert client.last_submission_evidence["accepted"] is True
    assert client.last_submission_evidence["recorded"] is True
    page = journal.read_page(limit=10)
    assert len(page["events"]) == 1
    event = page["events"][0]
    assert event["event_type"] == "SENT"
    assert event["execution_id"] == "execution-1"
    assert event["decision_id"] == "decision-1"
    assert event["sizing_id"] == "sizing-1"
    assert event["route_id"] == "route-1"
    assert event["payload"]["provider"] == "flashbots"
    assert event["payload"]["provider_method"] == "eth_sendPrivateTransaction"
    assert event["payload"]["submission_id"] == submission_id
    assert "must-not-be-stored" not in str(event["payload"])


def test_outbid_event_requires_explicit_provider_trace_evidence(tmp_path):
    from victor_ai_bot.aqe.mev.relay import RelayClient

    class _Rpc:
        url = "https://mev.api.blxrbdn.com"

    journal = _execution_event_repo(tmp_path)
    client = RelayClient(
        _Rpc(),
        event_journal=journal,
        event_identity=_execution_event_identity(),
        chain_id=1,
    )

    assert client.record_builder_trace({
        "status": "outbid",
        "bundle_hash": "0x" + ("b" * 64),
    }) is False
    assert journal.read_page(limit=10)["events"] == []

    recorded = client.record_builder_trace({
        "status": "outbid",
        "evidence_source": "bloxroute_builder_trace",
        "evidence_id": "builder-bid-77",
        "bundle_hash": "0x" + ("b" * 64),
        "competing_bundle_hash": "0x" + ("c" * 64),
        "own_bid_wei": "10",
        "winning_bid_wei": "12",
        "target_block": "84530001",
    })

    assert recorded is True
    events = journal.read_page(limit=10)["events"]
    assert len(events) == 1
    event = events[0]
    assert event["event_type"] == "OUTBID"
    assert event["payload"]["provider"] == "bloxroute"
    assert event["payload"]["evidence_source"] == "bloxroute_builder_trace"
    assert event["payload"]["evidence_id"] == "builder-bid-77"
    assert event["payload"]["winning_bid_wei"] == 12
