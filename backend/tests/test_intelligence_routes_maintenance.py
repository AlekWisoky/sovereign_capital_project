from types import SimpleNamespace

from fastapi.testclient import TestClient

from victor_ai_bot.runtime import MultiRuntimeBundle, RuntimeBundle
from victor_ai_bot.server import app
from victor_ai_bot.persistence.repositories.execution_event_journal_repository import ExecutionEventCursorError
import victor_ai_bot.api_routes.intelligence_routes as intelligence_routes


class _FakeAudit:
    def __init__(self, chain: str):
        self._chain = chain

    def latest(self, limit: int):
        return [{"id": f"{self._chain}-{i}", "ts": float(limit - i)} for i in range(min(limit, 2))]

    def get(self, decision_id: str):
        return {"id": str(decision_id), "chain": self._chain}


class _FakeXaiEngine:
    def __init__(self, chain: str):
        self.audit = _FakeAudit(chain)


class _FakeReliabilityTracker:
    def __init__(self, chain: str):
        self._chain = chain

    def state(self):
        return {"ok": True, "chain": self._chain, "reliability": 0.99}


class _FakeKdsEngine:
    def __init__(self, chain: str):
        self._chain = chain

    def state(self):
        return {"ok": True, "chain": self._chain, "mode": "observe"}


class _FakeRuntime:
    def __init__(self):
        self.cfg = SimpleNamespace(
            chain=SimpleNamespace(name="base"),
            safety=SimpleNamespace(slippage_bps=42, minProfitBps=7),
        )
        self._opps = [
            SimpleNamespace(
                id="opp-1",
                strategy="flash_arb",
                meta={
                    "margin_ratio": 1.25,
                    "brain": {"p_success": 0.91, "ev_wei": "123", "gas_mode": "fast"},
                    "overlay": {
                        "regime_label": "TRENDING",
                        "consensus_score": 0.77,
                        "mev_risk": 0.11,
                    },
                    "safety": {"slippage_bps": 12},
                    "intent_id": "intent-7",
                },
                route=SimpleNamespace(legs=[1, 2]),
            )
        ]

    async def pnl_summary(self, *, window: int):
        return {"window": int(window), "realized": "9.1"}

    def behaveagent_state(self):
        return {"ok": True, "confidence": 0.63}

    def blockspace_state(self):
        return {"ok": True, "lane": "private"}


class _FakeMultiRuntime:
    def chains(self):
        return ["base", "arbitrum"]


def _install_fakes(monkeypatch):
    monkeypatch.setattr(
        intelligence_routes,
        "xai_engine",
        lambda *, data_dir, chain: _FakeXaiEngine(str(chain)),
    )
    monkeypatch.setattr(
        intelligence_routes,
        "reliability_tracker",
        lambda *, data_dir, chain: _FakeReliabilityTracker(str(chain)),
    )
    monkeypatch.setattr(
        intelligence_routes,
        "kds_engine",
        lambda *, data_dir, chain: _FakeKdsEngine(str(chain)),
    )
    monkeypatch.setattr(
        intelligence_routes,
        "BUS",
        SimpleNamespace(snapshot=lambda: {"behaveagent": {"confidence": 0.88}}),
    )


def test_intelligence_routes_use_canonical_module(monkeypatch):
    _install_fakes(monkeypatch)
    runtime = _FakeRuntime()
    app.dependency_overrides[RuntimeBundle.dep] = lambda request=None: runtime
    client = TestClient(app)
    try:
        latest = client.get("/api/xai/latest")
        decision = client.get("/api/xai/decision/dec-1")
        reliability = client.get("/api/reliability/state")
        kds = client.get("/api/kds/state")
        explain = client.get("/api/inl/explain/opportunity/opp-1")
        scenario = client.post(
            "/api/inl/scenario_sweep",
            json={
                "changes": [
                    {"slippage_bps": 55, "minProfitBps": 8},
                    {"slippage_bps": "bad"},
                ]
            },
        )
        digest = client.get("/api/inl/daily_digest")

        assert latest.status_code == 200
        assert latest.json()["items"][0]["id"] == "base-0"
        assert decision.json()["item"]["id"] == "dec-1"
        assert reliability.json()["state"]["chain"] == "base"
        assert kds.json()["state"]["mode"] == "observe"
        body = explain.json()
        assert body["strategy"] == "flash_arb"
        assert body["why_this_strategy"]["legs"] == 2
        assert body["show_regime_confidence"]["confidence"] == 0.88
        assert body["intent_id"] == "intent-7"
        assert scenario.json()["scenarios"] == [
            {"slippage_bps": 55, "minProfitBps": "8", "note": "sweep_stub"}
        ]
        digest_body = digest.json()
        assert digest_body["pnl"]["window"] == 100
        assert digest_body["behaveagent"]["confidence"] == 0.63
        assert digest_body["blockspace"]["lane"] == "private"
    finally:
        app.dependency_overrides.pop(RuntimeBundle.dep, None)


def test_intelligence_multichain_routes_use_canonical_module(monkeypatch):
    _install_fakes(monkeypatch)
    runtime = _FakeMultiRuntime()
    app.dependency_overrides[MultiRuntimeBundle.dep] = lambda request=None: runtime
    client = TestClient(app)
    try:
        latest = client.get("/api/xai/multichain/latest")
        reliability = client.get("/api/reliability/multichain/state")
        kds = client.get("/api/kds/multichain/state")

        assert latest.status_code == 200
        items = latest.json()["items"]
        assert {item["id"].split("-")[0] for item in items} == {"base", "arbitrum"}
        assert reliability.json()["states"]["base"]["reliability"] == 0.99
        assert reliability.json()["states"]["arbitrum"]["chain"] == "arbitrum"
        assert kds.json()["states"]["base"]["mode"] == "observe"
        assert kds.json()["states"]["arbitrum"]["chain"] == "arbitrum"
    finally:
        app.dependency_overrides.pop(MultiRuntimeBundle.dep, None)


def test_runtime_request_dependencies_are_not_query_parameters():
    schema = app.openapi()
    paths = schema["paths"]
    targets = [
        "/api/xai/latest",
        "/api/xai/multichain/latest",
        "/api/reliability/state",
        "/api/reliability/multichain/state",
        "/api/kds/state",
        "/api/kds/multichain/state",
        "/api/treasury/goal",
    ]

    for path in targets:
        get_operation = paths[path]["get"]
        request_params = [
            parameter
            for parameter in get_operation.get("parameters", [])
            if parameter.get("name") == "request" and parameter.get("in") == "query"
        ]
        assert request_params == [], path



def test_execution_event_route_reads_canonical_replay_page(monkeypatch):
    _install_fakes(monkeypatch)
    monkeypatch.setenv("VICTOR_ADMIN_KEY", "test-admin-key")
    runtime = _FakeRuntime()
    calls = []

    class _EventRepo:
        def read_page(self, **kwargs):
            calls.append(kwargs)
            return {
                "events": [
                    {
                        "chain": "base",
                        "chain_id": 8453,
                        "sequence": 7,
                        "event_id": "event-7",
                        "event_type": "SIM_PASS",
                        "decision_id": "decision-1",
                        "sizing_id": "sizing-1",
                        "execution_id": "execution-1",
                        "receipt_id": "",
                        "route_id": "route-1",
                        "payload": {"simulation_digest": "digest-1"},
                    }
                ],
                "next_cursor": "next",
                "has_more": False,
                "cursor_expired": False,
                "requested_after_sequence": 6,
                "oldest_available_sequence": 1,
                "latest_sequence": 7,
                "limit": 10,
            }

    runtime._execution_event_repo = _EventRepo()
    app.dependency_overrides[RuntimeBundle.dep] = lambda request=None: runtime
    client = TestClient(app)
    try:
        response = client.get(
            "/api/execution/events",
            params={
                "cursor": "cursor-6",
                "limit": 10,
                "decision_id": "decision-1",
                "execution_id": "execution-1",
            },
            headers={"X-Admin-Key": "test-admin-key"},
        )

        assert response.status_code == 200
        body = response.json()
        assert body["events"][0]["event_id"] == "event-7"
        assert body["events"][0]["chain_id"] == 8453
        assert body["events"][0]["decision_id"] == "decision-1"
        assert body["events"][0]["execution_id"] == "execution-1"
        assert body["next_cursor"] == "next"
        assert calls == [
            {
                "cursor": "cursor-6",
                "limit": 10,
                "identity_filters": {
                    "decision_id": "decision-1",
                    "sizing_id": "",
                    "execution_id": "execution-1",
                    "receipt_id": "",
                    "route_id": "",
                },
            }
        ]
    finally:
        app.dependency_overrides.pop(RuntimeBundle.dep, None)


def test_execution_event_route_fails_closed_when_repository_or_cursor_is_invalid(monkeypatch):
    _install_fakes(monkeypatch)
    monkeypatch.setenv("VICTOR_ADMIN_KEY", "test-admin-key")
    runtime = _FakeRuntime()
    app.dependency_overrides[RuntimeBundle.dep] = lambda request=None: runtime
    client = TestClient(app)
    try:
        unauthorized = client.get("/api/execution/events")
        assert unauthorized.status_code == 401
        assert unauthorized.json()["detail"] == "admin_key_required"

        headers = {"X-Admin-Key": "test-admin-key"}
        unavailable = client.get("/api/execution/events", headers=headers)
        assert unavailable.status_code == 503
        assert unavailable.json()["detail"] == "execution_event_journal_unavailable"

        class _InvalidCursorRepo:
            def read_page(self, **kwargs):
                raise ExecutionEventCursorError("execution_event_cursor_invalid")

        runtime._execution_event_repo = _InvalidCursorRepo()
        invalid = client.get(
            "/api/execution/events", params={"cursor": "invalid"}, headers=headers
        )
        assert invalid.status_code == 400
        assert invalid.json()["detail"] == "execution_event_cursor_invalid"
    finally:
        app.dependency_overrides.pop(RuntimeBundle.dep, None)

def test_execution_artifact_route_requires_admin_and_exact_identity(monkeypatch):
    _install_fakes(monkeypatch)
    monkeypatch.setenv("VICTOR_ADMIN_KEY", "test-admin-key")
    runtime = _FakeRuntime()
    calls = []

    class _ArtifactRepo:
        available = True

        def get_artifact(self, artifact_ref, *, identity_filters):
            calls.append((artifact_ref, dict(identity_filters)))
            if identity_filters["decision_id"] != "decision-1":
                return None
            if identity_filters["execution_id"] != "execution-1":
                return None
            return {
                "artifact_ref": artifact_ref,
                "decision_id": "decision-1",
                "execution_id": "execution-1",
                "sizing_id": "sizing-1",
                "route_id": "route-1",
                "calldata": "0x1234",
                "calldata_sha256": "digest",
                "simulation_id": "sim-1",
                "block_number": 123,
                "simulation_trace": {"calls": [{"method": "eth_call", "ok": True}]},
            }

    runtime._execution_artifact_repo = _ArtifactRepo()
    app.dependency_overrides[RuntimeBundle.dep] = lambda request=None: runtime
    client = TestClient(app)
    try:
        params = {
            "decision_id": "decision-1",
            "execution_id": "execution-1",
            "sizing_id": "sizing-1",
            "route_id": "route-1",
        }
        path = "/api/execution/artifacts/" + ("a" * 32)
        unauthorized = client.get(path, params=params)
        assert unauthorized.status_code == 401

        response = client.get(path, params=params, headers={"X-Admin-Key": "test-admin-key"})
        assert response.status_code == 200
        assert response.json()["artifact"]["calldata"] == "0x1234"

        mismatch = client.get(
            path,
            params={**params, "execution_id": "other-execution"},
            headers={"X-Admin-Key": "test-admin-key"},
        )
        assert mismatch.status_code == 404
        assert mismatch.json()["detail"] == "execution_artifact_not_found"
        assert len(calls) == 2
    finally:
        app.dependency_overrides.pop(RuntimeBundle.dep, None)
