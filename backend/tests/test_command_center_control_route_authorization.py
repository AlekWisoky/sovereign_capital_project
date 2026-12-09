from types import SimpleNamespace

from fastapi.testclient import TestClient

from victor_ai_bot.server import app


class _CommandCenterRouteRuntime:
    def __init__(self):
        self._cc = SimpleNamespace(
            controls=SimpleNamespace(
                paused=True,
                control_mode="view_only",
                sandbox_only=False,
                allocations_frozen=False,
                defensive_mode=False,
                reduce_exposure_half=False,
                governance_enabled=True,
                mutation_enabled=True,
                aggression_mode="balanced",
                full_system_enabled=False,
                force_send_mode="",
                force_gas_mode="",
            ),
            audit=SimpleNamespace(tail=lambda limit=200: []),
        )
        self.calls = []

        def set_controls(patch, actor="operator", reason=""):
            for key, value in patch.items():
                setattr(self._cc.controls, key, value)
            return {"ok": True, "patch": dict(patch), "reason": reason}

        self._cc.set_controls = set_controls

    def set_settings(self, **kwargs):
        self.calls.append(kwargs)


def test_command_center_route_blocks_bare_unpause_when_capital_policy_disallows_it(monkeypatch):
    monkeypatch.setenv("VICTOR_ADMIN_KEY", "secret")
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.command_center_service.AuxiliaryStateService.capital_policy",
        lambda self, runtime: {
            "commandCenter": {
                "autoAllowed": False,
                "autoBlockers": ["capital_policy_auto_disabled"],
            }
        },
    )
    runtime = _CommandCenterRouteRuntime()
    runtime._cc.controls.paused = False
    runtime._cc.controls.control_mode = "auto"
    monkeypatch.setattr(app.state, "runtime", runtime, raising=False)

    response = TestClient(app).post(
        "/api/commandcenter/control",
        json={"patch": {"paused": False}, "reason": "operator resume"},
        headers={"X-Admin-Key": "secret"},
    )

    assert response.status_code == 200
    assert response.json()["ok"] is False
    assert response.json()["reason_code"] == "capital_policy_auto_disabled"
    assert runtime.calls == []
    assert runtime._cc.controls.control_mode == "auto"
    assert runtime._cc.controls.paused is False


def test_command_center_route_rejects_string_boolean_unpause_before_mutation(monkeypatch):
    monkeypatch.setenv("VICTOR_ADMIN_KEY", "secret")
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.command_center_service.AuxiliaryStateService.capital_policy",
        lambda self, runtime: {"commandCenter": {"autoAllowed": False}},
    )
    runtime = _CommandCenterRouteRuntime()
    runtime._cc.controls.paused = True
    runtime._cc.controls.control_mode = "auto"
    runtime._cc.controls.mutation_enabled = False
    monkeypatch.setattr(app.state, "runtime", runtime, raising=False)

    response = TestClient(app).post(
        "/api/commandcenter/control",
        json={"patch": {"paused": "false"}, "reason": ""},
        headers={"X-Admin-Key": "secret"},
    )

    assert response.status_code == 200
    assert response.json()["ok"] is False
    assert response.json()["reason_code"] == "reason_required_for_posture_widening"
    assert runtime.calls == []
    assert runtime._cc.controls.paused is True
    assert runtime._cc.controls.control_mode == "auto"
