from __future__ import annotations

import asyncio
from typing import Any, Dict

from .treasury_governance_truth import treasury_governance_view

_SAFE_TREASURY_OVERLAY_EXCEPTIONS = (
    AttributeError,
    RuntimeError,
    TypeError,
    ValueError,
)

_SAFE_TREASURY_OVERLAY_LOCAL_EXCEPTIONS = _SAFE_TREASURY_OVERLAY_EXCEPTIONS + (
    KeyError,
    OSError,
)


class RuntimeTreasuryOverlayFacade:
    """Post-decision treasury overlay compatibility facade.

    This isolates additive, deterministic treasury-guided borrow scaling away
    from RuntimeBundle's orchestration loop while preserving the exact
    conditions under which a selected decision may receive a higher
    ``borrow_mult``.
    """

    def _treasury_overlay_guidance(
        self, *, treasury_state: Dict[str, Any] | None
    ) -> Dict[str, float | str | bool]:
        try:
            governance = treasury_governance_view(dict(treasury_state or {}))
            return {
                "cap": float(governance.get("effective_borrow_mult_target_cap", 1.0)),
                "level": str(governance.get("effective_aggressiveness_level") or "LOW").upper(),
                "urgency": float(governance.get("urgency_factor") or 0.0),
                "blocked": bool(governance.get("blocked", False)),
                "reason": str(governance.get("reason") or "ok"),
            }
        except _SAFE_TREASURY_OVERLAY_LOCAL_EXCEPTIONS:
            return {"cap": 0.0, "level": "LOW", "urgency": 0.0, "blocked": True, "reason": "treasury_state_unavailable"}

    def _flashloan_sizing(self, decision: Any) -> Dict[str, Any] | None:
        metadata = getattr(decision, "metadata", None)
        metadata = metadata if isinstance(metadata, dict) else {}
        flashloan = metadata.get("flashloan_resilience")
        flashloan = flashloan if isinstance(flashloan, dict) else {}
        sizing = flashloan.get("sizing")
        return sizing if isinstance(sizing, dict) else None

    def _zero_decision(self, decision: Any) -> Any:
        if decision is not None:
            try:
                decision.size_mult = 0.0
                decision.borrow_mult = 0.0
            except (AttributeError, TypeError, ValueError):
                pass
        return decision

    def _apply_flashloan_sizing(
        self, *, decision: Any, sizing: Dict[str, Any], current: float
    ) -> Any:
        if sizing.get("allowed") is not True:
            return self._zero_decision(decision)
        authorized_borrow = sizing.get("borrow_mult")
        if authorized_borrow is None:
            decision.borrow_mult = 0.0
            return decision
        decision.borrow_mult = min(current, max(0.0, float(authorized_borrow)))
        return decision

    def _tier_borrow_bump(
        self, *, current: float, guidance: Dict[str, float | str | bool]
    ) -> float:
        level = str(guidance.get("level", "LOW") or "LOW").upper()
        urgency = float(guidance.get("urgency", 0.0) or 0.0)
        tier_target = {
            "MODERATE": 1.10,
            "HIGH": 1.25,
            "MAXIMUM": 1.40,
        }.get(level, 1.0)
        urgency_scale = max(1.0, min(1.25, 1.0 + max(0.0, urgency) * 0.08))
        return max(current, tier_target) * urgency_scale

    def _apply_non_flashloan_overlay(
        self,
        *,
        decision: Any,
        guidance: Dict[str, float | str | bool],
        current: float,
        cap: float,
        regime_label: str,
    ) -> Any:
        if bool(guidance.get("blocked", False)):
            return decision
        if cap <= 0.0:
            decision.borrow_mult = 0.0
            return decision
        if current > cap:
            decision.borrow_mult = float(cap)
            return decision
        p_success = float(getattr(decision, "p_success", 0.0) or 0.0)
        if current <= 0.0 or cap <= current or p_success < 0.85 or str(regime_label) == "unknown":
            return decision
        decision.borrow_mult = float(
            min(cap, self._tier_borrow_bump(current=current, guidance=guidance))
        )
        return decision

    def _apply_treasury_borrow_overlay(
        self,
        *,
        decision: Any,
        treasury_state: Dict[str, Any] | None,
        regime_label: str,
    ) -> Any:
        """Apply only bounded, non-authoritative treasury borrow guidance."""
        try:
            if decision is None or getattr(decision, "action", "skip") != "trade":
                return decision
            guidance = self._treasury_overlay_guidance(treasury_state=treasury_state)
            raw_cap = guidance.get("cap", 1.0)
            cap = max(0.0, min(5.0, float(1.0 if raw_cap is None else raw_cap)))
            raw_current = getattr(decision, "borrow_mult", None)
            current = max(0.0, float(1.0 if raw_current is None else raw_current))
            sizing = self._flashloan_sizing(decision)
            if sizing is not None:
                return self._apply_flashloan_sizing(
                    decision=decision, sizing=sizing, current=current
                )
            return self._apply_non_flashloan_overlay(
                decision=decision,
                guidance=guidance,
                current=current,
                cap=cap,
                regime_label=regime_label,
            )
        except _SAFE_TREASURY_OVERLAY_EXCEPTIONS + (asyncio.QueueFull,):
            return self._zero_decision(decision)
