from __future__ import annotations

import hashlib
import json
from typing import Any, Mapping

_VALID_AGGRESSION = {"conservative", "balanced", "aggressive"}


def _text(value: Any) -> str:
    return str(value or "").strip()


def _dict(value: Any) -> dict[str, Any]:
    return dict(value) if isinstance(value, Mapping) else {}


def _number(value: Any, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return float(default)


def _controls(runtime: Any) -> Any:
    try:
        return getattr(getattr(runtime, "_cc", None), "controls", None)
    except (AttributeError, TypeError, ValueError):
        return None


def _goal_state(runtime: Any) -> dict[str, Any]:
    unavailable = {
        "_wealth_goal_status": "unavailable",
        "_wealth_goal_reason_code": "wealth_goal_service_unavailable",
    }
    try:
        service = getattr(runtime, "_wealth_goal_service", None)
        if service is None or not hasattr(service, "state"):
            return unavailable
        raw = service.state(runtime)
        if not isinstance(raw, Mapping):
            return {**unavailable, "_wealth_goal_reason_code": "wealth_goal_state_invalid"}
        if "ok" in raw and raw.get("ok") is not True:
            reason_code = _text(raw.get("reason_code") or raw.get("error") or "wealth_goal_state_unavailable")
            status = "unconfigured" if reason_code == "treasury_goal_unavailable" else "unavailable"
            return {"_wealth_goal_status": status, "_wealth_goal_reason_code": reason_code}
        state = raw.get("state")
        if not isinstance(state, Mapping) or not state:
            return {**unavailable, "_wealth_goal_reason_code": "wealth_goal_state_empty"}
        normalized = _dict(raw.get("goal"))
        normalized.update(_dict(state))
        if not normalized:
            return {**unavailable, "_wealth_goal_reason_code": "wealth_goal_state_empty"}
        normalized["_wealth_goal_status"] = "available"
        return normalized
    except (AttributeError, KeyError, OSError, RuntimeError, TypeError, ValueError):
        return {**unavailable, "_wealth_goal_reason_code": "wealth_goal_state_failed"}


def _recommendation(runtime: Any) -> dict[str, Any]:
    for attr in ("_ai_recommendation", "_recommendation", "_launch_recommendation"):
        try:
            value = getattr(runtime, attr, None)
            if isinstance(value, Mapping):
                return dict(value)
        except (AttributeError, TypeError, ValueError):
            continue
    return {}


def resolve_operator_intent(runtime: Any) -> dict[str, Any]:
    controls = _controls(runtime)
    aggression = _text(getattr(controls, "aggression_mode", "balanced")).lower()
    if aggression not in _VALID_AGGRESSION:
        aggression = "balanced"
    risk = max(0.10, min(1.0, _number(getattr(controls, "risk_multiplier", 1.0), 1.0)))
    goal_state = _goal_state(runtime)
    goal = _dict(goal_state.get("goal"))
    if not goal:
        goal = goal_state
    recommendation = _recommendation(runtime)
    target = goal.get("target_amount") or goal.get("targetAmount") or goal.get("target_wealth_usd") or goal.get("target_capital_usd")
    horizon = goal.get("timeframe_days") or goal.get("timeframeDays")
    if not horizon and goal.get("time_horizon_seconds"):
        horizon = _number(goal.get("time_horizon_seconds")) / 86400.0
    return {
        "aggression_mode": aggression,
        "risk_multiplier": round(risk, 6),
        "wealth_goal_status": _text(goal_state.get("_wealth_goal_status") or "unconfigured"),
        "wealth_goal_reason_code": _text(goal_state.get("_wealth_goal_reason_code")),
        "goal": {
            "target_amount": _text(target),
            "target_return_pct": round(_number(goal.get("target_return_percentage") or goal.get("target_return_pct") or goal.get("targetReturnPct")), 6),
            "timeframe_days": round(_number(horizon), 6),
            "capital_commitment_pct": round(_number(goal.get("capitalCommitmentPct") if goal.get("capitalCommitmentPct") is not None else goal.get("capital_commitment_pct"), 25.0), 6),
            "aggressiveness_cap": round(_number(goal.get("aggressivenessCap") if goal.get("aggressivenessCap") is not None else goal.get("aggressiveness_cap"), 1.0), 6),
            "goal_id": _text(_dict(goal_state.get("meta")).get("active_goal_id")),
            "goal_revision": int(_number(_dict(goal_state.get("meta")).get("goal_revision"), 1)),
            "current_return_pct": round(_number(goal_state.get("currentReturnPct") or goal_state.get("current_return_pct")), 6),
            "drawdown_pct": round(_number(goal_state.get("drawdownPct") or goal_state.get("drawdown_pct")), 6),
        },
        "ai_recommendation": {
            "present": bool(recommendation),
            "action": _text(recommendation.get("action")),
            "posture": _text(recommendation.get("posture")),
            "confidence": round(_number(recommendation.get("confidence")), 6),
            "source": _text(recommendation.get("source") or recommendation.get("kind")),
        },
        "authority": "operator_intent_only",
    }


def intent_fingerprint(intent: Mapping[str, Any]) -> str:
    payload = json.dumps(dict(intent), sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]
