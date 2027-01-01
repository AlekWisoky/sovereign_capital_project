from __future__ import annotations

import math
from typing import Any, Dict


def reinvestment_policy(
    *,
    reinvestable_profit_usd: float,
    aggressiveness_level: str,
    auto_reinvest_enabled: bool,
) -> Dict[str, Any]:
    level = str(aggressiveness_level or "LOW").upper()
    advisory = 0.45 if level == "LOW" else (0.58 if level == "MODERATE" else 0.68)
    active = advisory if bool(auto_reinvest_enabled) else 0.0
    reserve = 0.30 if level == "LOW" else 0.22
    treasury = 0.20 if level == "LOW" else (0.15 if level == "MODERATE" else 0.10)
    governance = max(0.0, 1.0 - (active + reserve + treasury))
    try:
        available = float(reinvestable_profit_usd)
    except (TypeError, ValueError, OverflowError):
        available = 0.0
    if not math.isfinite(available) or available < 0.0:
        available = 0.0
    budget = available * active
    return {
        "reinvest_pct": active,
        "advisory_reinvest_pct": advisory,
        "reserve_pct": reserve,
        "treasury_pct": treasury,
        "governance_pct": governance,
        "reinvestable_profit_usd": round(available, 8),
        "reinvestment_budget_usd": round(budget, 8),
        "reinvestment_execution_authorized": False,
        "reinvestment_block_reason": (
            "capital_authority_credit_and_fresh_asset_quote_required"
            if budget > 0.0
            else ""
        ),
        "reinvest_wei": 0,
        "reserve_wei": 0,
        "treasury_wei": 0,
        "governance_wei": 0,
    }
