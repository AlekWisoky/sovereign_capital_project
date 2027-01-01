from __future__ import annotations

from types import SimpleNamespace

from victor_ai_bot.runtime_services.command_center_service import CommandCenterService
from victor_ai_bot.runtime_services.operator_summary_service import OperatorSummaryService


class _CC:
    def __init__(
        self,
        *,
        paused: bool = True,
        control_mode: str = "view_only",
        mutation_enabled: bool = True,
        governance_enabled: bool = True,
        allocations_frozen: bool = False,
    ):
        self.controls = SimpleNamespace(
            paused=paused,
            control_mode=control_mode,
            sandbox_only=False,
            allocations_frozen=allocations_frozen,
            defensive_mode=False,
            reduce_exposure_half=False,
            governance_enabled=governance_enabled,
            mutation_enabled=mutation_enabled,
            kelly_enabled=False,
            auto_reinvest_enabled=False,
            aggression_mode="balanced",
            full_system_enabled=False,
            force_send_mode="",
            force_gas_mode="",
        )
        self.audit = SimpleNamespace(tail=lambda limit=200: [])

    def set_controls(self, patch, actor="operator", reason=""):
        for k, v in patch.items():
            setattr(self.controls, k, v)
        return {"ok": True, "patch": patch, "reason": reason}


class _RT:
    def __init__(self, **kwargs):
        self._cc = _CC(**kwargs)
        self.calls = []

    def set_settings(self, **kwargs):
        self.calls.append(kwargs)


def test_command_center_requires_reason_for_posture_widening():
    rt = _RT(paused=True, control_mode="view_only")
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"controlMode": "auto"}, "reason": ""}
    )
    assert result.ok is False
    assert result.error == "reason_required_for_posture_widening"
    assert result.payload["review_required"] is True


def test_command_center_blocks_governance_disable_without_pause():
    rt = _RT(paused=False, control_mode="assist")
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"governanceEnabled": False}, "reason": "maintenance"}
    )
    assert result.ok is False
    assert result.error == "pause_required_before_governance_disable"


def test_command_center_blocks_auto_mode_while_allocations_frozen():
    rt = _RT(paused=True, control_mode="view_only", allocations_frozen=True)
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"controlMode": "auto"}, "reason": "resume"}
    )
    assert result.ok is False
    assert result.error == "allocations_frozen"


class _CCInvalid(_CC):
    def set_controls(self, patch, actor="operator", reason=""):
        return {
            "ok": False,
            "status": "invalid",
            "reason_code": "invalid_control_patch",
            "error": "invalid_control_patch",
        }


class _RTInvalid(_RT):
    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self._cc = _CCInvalid(**kwargs)


def test_command_center_surfaces_overlay_validation_failure_without_mutating_runtime():
    rt = _RTInvalid(paused=True, control_mode="view_only")
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"sandboxOnly": "not-a-bool"}, "reason": "maintenance"}
    )
    assert result.ok is False
    assert result.error == "invalid_control_patch"
    assert rt.calls == []
    assert rt._cc.controls.sandbox_only is False




def test_command_center_accepts_top_level_control_fields_for_backward_compatible_operator_payloads():
    rt = _RT(paused=True, control_mode="view_only", mutation_enabled=True, governance_enabled=True)
    result = CommandCenterService().apply_controls(
        rt, {"controlMode": "assist", "reason": "resume in assist"}
    )
    assert result.ok is True
    assert result.payload["patch"]["control_mode"] == "assist"
    assert result.payload["reason"] == "resume in assist"
    assert rt._cc.controls.control_mode == "assist"
    assert rt._cc.controls.paused is False
    assert rt.calls == [{"auto_trading": False}]


def test_command_center_rejects_empty_control_payload_instead_of_silent_noop():
    rt = _RT(paused=True, control_mode="view_only")
    result = CommandCenterService().apply_controls(rt, {"reason": "no actual change"})
    assert result.ok is False
    assert result.error == "empty_control_patch"
    assert result.payload["status"] == "invalid"
    assert rt.calls == []


def test_command_center_rejects_ambiguous_nested_and_top_level_control_conflicts():
    rt = _RT(paused=True, control_mode="view_only")
    result = CommandCenterService().apply_controls(
        rt,
        {
            "patch": {"controlMode": "assist"},
            "controlMode": "auto",
            "reason": "ambiguous request",
        },
    )
    assert result.ok is False
    assert result.error == "ambiguous_control_patch"
    assert result.payload["status"] == "invalid"
    assert rt.calls == []


def test_emergency_pause_disables_runtime_auto_trading_without_erasing_requested_mode():
    rt = _RT(paused=False, control_mode="auto")
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"paused": True}, "reason": "emergency pause"}
    )
    assert result.ok is True
    assert rt._cc.controls.control_mode == "auto"
    assert rt._cc.controls.paused is True
    assert rt.calls == [{"auto_trading": False}]


def test_auto_mode_enables_runtime_auto_trading_only_after_backend_policy_allows(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.command_center_service.AuxiliaryStateService.capital_policy",
        lambda self, runtime: {"commandCenter": {"autoAllowed": True}},
    )
    rt = _RT(paused=False, control_mode="assist")
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"controlMode": "auto"}, "reason": "operator requested auto"}
    )
    assert result.ok is True
    assert rt._cc.controls.control_mode == "auto"
    assert rt._cc.controls.paused is False
    assert rt.calls == [{"auto_trading": True}]



def test_bare_unpause_on_auto_posture_is_guarded_by_capital_policy(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.command_center_service.AuxiliaryStateService.capital_policy",
        lambda self, runtime: {
            "commandCenter": {
                "autoAllowed": False,
                "autoBlockers": ["capital_policy_auto_disabled"],
            }
        },
    )
    rt = _RT(paused=False, control_mode="auto")
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"paused": False}, "reason": "operator resume"}
    )
    assert result.ok is False
    assert result.error == "capital_policy_auto_disabled"
    assert rt.calls == []
    assert rt._cc.controls.control_mode == "auto"
    assert rt._cc.controls.paused is False


def test_bare_unpause_on_auto_posture_is_blocked_when_allocations_are_frozen(monkeypatch):
    rt = _RT(
        paused=True,
        control_mode="auto",
        mutation_enabled=True,
        governance_enabled=True,
        allocations_frozen=True,
    )
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"paused": False}, "reason": "operator resume"}
    )
    assert result.ok is False
    assert result.error == "allocations_frozen"
    assert rt.calls == []
    assert rt._cc.controls.paused is True


def test_bare_unpause_on_auto_posture_requires_mutation_and_governance(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.command_center_service.AuxiliaryStateService.capital_policy",
        lambda self, runtime: {"commandCenter": {"autoAllowed": True}},
    )
    rt = _RT(
        paused=False,
        control_mode="auto",
        mutation_enabled=False,
        governance_enabled=True,
    )
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"paused": False}, "reason": "operator resume"}
    )
    assert result.ok is False
    assert result.error == "mutation_disabled"
    assert rt.calls == []


def test_operator_summary_prefers_runtime_auto_trading_over_stale_metrics():
    runtime = SimpleNamespace(_auto_trading=False)
    assert OperatorSummaryService._execution_auto_trading(
        runtime, {"auto_trading": True}
    ) is False

    runtime._auto_trading = True
    assert OperatorSummaryService._execution_auto_trading(
        runtime, {"auto_trading": False}
    ) is True


def test_operator_summary_uses_metrics_only_when_runtime_switch_is_unavailable():
    runtime = SimpleNamespace()
    assert OperatorSummaryService._execution_auto_trading(
        runtime, {"auto_trading": True}
    ) is True



def test_string_boolean_unpause_values_are_normalized_before_authorization(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.command_center_service.AuxiliaryStateService.capital_policy",
        lambda self, runtime: {"commandCenter": {"autoAllowed": False}},
    )
    for value in ("false", "0", "no", "off", " FALSE "):
        rt = _RT(
            paused=True,
            control_mode="auto",
            mutation_enabled=True,
            governance_enabled=True,
        )
        result = CommandCenterService().apply_controls(
            rt, {"patch": {"paused": value}, "reason": "operator resume"}
        )
        assert result.ok is False, value
        assert result.error == "capital_policy_auto_disabled", value
        assert rt.calls == [], value
        assert rt._cc.controls.paused is True, value


def test_command_center_rejects_invalid_boolean_before_guard_or_mutation():
    rt = _RT(paused=True, control_mode="auto")
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"paused": "sometimes"}, "reason": "operator request"}
    )
    assert result.ok is False
    assert result.error == "invalid_control_patch"
    assert result.payload["details"]["errors"][0]["reason_code"] == "invalid_boolean_value"
    assert rt.calls == []
    assert rt._cc.controls.paused is True


def test_bare_unpause_is_denied_when_governance_is_disabled():
    rt = _RT(
        paused=True,
        control_mode="auto",
        mutation_enabled=True,
        governance_enabled=False,
    )
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"paused": False}, "reason": "operator resume"}
    )
    assert result.ok is False
    assert result.error == "governance_disabled"
    assert rt.calls == []
    assert rt._cc.controls.paused is True


def test_bare_unpause_requires_reason_before_other_authorization_gates():
    rt = _RT(paused=True, control_mode="auto")
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"paused": False}, "reason": ""}
    )
    assert result.ok is False
    assert result.error == "reason_required_for_posture_widening"
    assert rt.calls == []
    assert rt._cc.controls.paused is True


def test_bare_unpause_denies_when_capital_policy_document_is_missing(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.command_center_service.AuxiliaryStateService.capital_policy",
        lambda self, runtime: {},
    )
    rt = _RT(paused=True, control_mode="auto")
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"paused": False}, "reason": "operator resume"}
    )
    assert result.ok is False
    assert result.error == "capital_policy_unavailable"
    assert rt.calls == []
    assert rt._cc.controls.paused is True


def test_view_only_mode_synchronizes_pause_and_never_enables_runtime_auto_trading():
    rt = _RT(paused=False, control_mode="assist")
    result = CommandCenterService().apply_controls(
        rt, {"patch": {"controlMode": "view_only"}, "reason": "return to view only"}
    )
    assert result.ok is True
    assert rt._cc.controls.control_mode == "view_only"
    assert rt._cc.controls.paused is True
    assert rt.calls == [{"auto_trading": False}]


def test_command_center_aggression_mode_updates_treasury_runtime_override():
    rt = _RT(paused=False, control_mode="assist")
    rt._treasury = SimpleNamespace(cfg=SimpleNamespace(meta={}))
    result = CommandCenterService().apply_controls(
        rt,
        {"patch": {"aggressionMode": "aggressive"}, "reason": "operator risk posture change"},
    )
    assert result.ok is True
    assert rt._cc.controls.aggression_mode == "aggressive"
    assert rt._treasury.cfg.meta["aggression_mode_override"] == "aggressive"



def test_command_center_requires_reason_for_enabling_capital_risk_toggles():
    for field in ("kelly_enabled", "auto_reinvest_enabled"):
        rt = _RT(paused=False, control_mode="assist")
        result = CommandCenterService().apply_controls(
            rt, {"patch": {field: True}, "reason": ""}
        )
        assert result.ok is False, field
        assert result.error == "reason_required_for_posture_widening", field
        assert getattr(rt._cc.controls, field) is False, field
        assert rt.calls == [], field


def test_command_center_requires_mutation_and_governance_for_enabling_capital_risk_toggles():
    for field in ("kelly_enabled", "auto_reinvest_enabled"):
        mutation_locked = _RT(
            paused=False,
            control_mode="assist",
            mutation_enabled=False,
            governance_enabled=True,
        )
        result = CommandCenterService().apply_controls(
            mutation_locked, {"patch": {field: True}, "reason": "enable capital control"}
        )
        assert result.ok is False, field
        assert result.error == "mutation_disabled", field
        assert getattr(mutation_locked._cc.controls, field) is False, field
        assert mutation_locked.calls == [], field

        governance_locked = _RT(
            paused=False,
            control_mode="assist",
            mutation_enabled=True,
            governance_enabled=False,
        )
        result = CommandCenterService().apply_controls(
            governance_locked, {"patch": {field: True}, "reason": "enable capital control"}
        )
        assert result.ok is False, field
        assert result.error == "governance_disabled", field
        assert getattr(governance_locked._cc.controls, field) is False, field
        assert governance_locked.calls == [], field


def test_disabling_capital_risk_toggles_remains_available_under_mutation_lock():
    rt = _RT(
        paused=False,
        control_mode="assist",
        mutation_enabled=False,
        governance_enabled=False,
    )
    rt._cc.controls.kelly_enabled = True
    rt._cc.controls.auto_reinvest_enabled = True

    result = CommandCenterService().apply_controls(
        rt,
        {"patch": {"kellyEnabled": False, "autoReinvestEnabled": False}, "reason": ""},
    )

    assert result.ok is True
    assert rt._cc.controls.kelly_enabled is False
    assert rt._cc.controls.auto_reinvest_enabled is False
    assert rt.calls == []



def test_auto_to_assist_control_mode_only_patch_disables_runtime_auto_trading():
    rt = _RT(paused=False, control_mode="auto")
    result = CommandCenterService().apply_controls(
        rt,
        {"patch": {"controlMode": "assist"}, "reason": "return to supervised operation"},
    )
    assert result.ok is True
    assert rt._cc.controls.control_mode == "assist"
    assert rt._cc.controls.paused is False
    assert rt.calls == [{"auto_trading": False}]


def test_pause_then_resume_auto_posture_resynchronizes_runtime_auto_trading(monkeypatch):
    monkeypatch.setattr(
        "victor_ai_bot.runtime_services.command_center_service.AuxiliaryStateService.capital_policy",
        lambda self, runtime: {"commandCenter": {"autoAllowed": True}},
    )
    rt = _RT(paused=False, control_mode="auto")
    service = CommandCenterService()

    paused = service.apply_controls(
        rt, {"patch": {"paused": True}, "reason": "temporary safety pause"}
    )
    assert paused.ok is True
    assert rt._cc.controls.control_mode == "auto"
    assert rt._cc.controls.paused is True
    assert rt.calls[-1] == {"auto_trading": False}

    resumed = service.apply_controls(
        rt, {"patch": {"paused": False}, "reason": "resume after safety review"}
    )
    assert resumed.ok is True
    assert rt._cc.controls.control_mode == "auto"
    assert rt._cc.controls.paused is False
    assert rt.calls[-1] == {"auto_trading": True}
