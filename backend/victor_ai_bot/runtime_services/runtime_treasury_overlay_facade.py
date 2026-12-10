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

    def _apply_treasury_borrow_overlay(
        self,
        *,
        decision: Any,
        treasury_state: Dict[str, Any] | None,
        regime_label: str,
    ) -> Any:
        """Best-effort treasury-guided borrow scaling for a selected decision."""
        try:
            if decision is None or getattr(decision, "action", "skip") != "trade":
                return decision
            guidance = self._treasury_overlay_guidance(treasury_state=treasury_state)
            raw_cap = guidance.get("cap", 1.0)
            cap = max(0.0, min(5.0, float(1.0 if raw_cap is None else raw_cap)))
            raw_current = getattr(decision, "borrow_mult", None)
            cur = max(0.0, float(1.0 if raw_current is None else raw_current))

            # Flash-loan sizing is the authoritative intersection of provider,
            # treasury, wealth, family, route, distortion, fragility, and pool
            # ceilings. A later treasury overlay must never widen that result.
            decision_meta = getattr(decision, "metadata", None)
            decision_meta = decision_meta if isinstance(decision_meta, dict) else {}
            flashloan = decision_meta.get("flashloan_resilience")
            flashloan = flashloan if isinstance(flashloan, dict) else {}
            sizing = flashloan.get("sizing")
            if isinstance(sizing, dict):
                if sizing.get("allowed") is not True:
                    decision.size_mult = 0.0
                    decision.borrow_mult = 0.0
                    return decision
                authorized_borrow = sizing.get("borrow_mult")
                if authorized_borrow is None:
                    decision.borrow_mult = 0.0
                    return decision
                decision.borrow_mult = min(cur, max(0.0, float(authorized_borrow)))
                return decision

            if bool(guidance.get("blocked", False)):
                # The authoritative treasury gate handles approval failures;
                # this compatibility overlay must not rewrite that decision.
                return decision
            if cap <= 0.0:
                decision.borrow_mult = 0.0
                return decision
            if cur > cap:
                decision.borrow_mult = float(cap)
                return decision

            p_success = float(getattr(decision, "p_success", 0.0) or 0.0)
            if cur <= 0.0 or cap <= cur or p_success < 0.85 or str(regime_label) == "unknown":
                return decision

            bump = 1.0
            level = str(guidance.get("level", "LOW") or "LOW").upper()
            urgency = float(guidance.get("urgency", 0.0) or 0.0)
            if level == "MODERATE":
                bump = max(cur, 1.10)
            elif level == "HIGH":
                bump = max(cur, 1.25)
            elif level == "MAXIMUM":
                bump = max(cur, 1.40)
            bump *= max(1.0, min(1.25, 1.0 + max(0.0, urgency) * 0.08))
            decision.borrow_mult = float(min(cap, bump))
            return decision
        except _SAFE_TREASURY_OVERLAY_EXCEPTIONS + (asyncio.QueueFull,):
            if decision is not None:
                try:
                    decision.size_mult = 0.0
                    decision.borrow_mult = 0.0
                except (AttributeError, TypeError, ValueError):
                    pass
            return decision
