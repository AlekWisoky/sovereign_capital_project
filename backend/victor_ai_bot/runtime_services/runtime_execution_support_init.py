from __future__ import annotations

import os
from typing import Any

from ..analytics import BlockspaceIntel, QuickSightAnalyticsRuntime
from ..aqe.agents.hub import AgentHub
from ..aqe.coordination import SharedFeatureBus, AgentConsensusEngine, AgentPerformanceTracker
from ..aqe.execution import ExecutionOrchestrator
from ..aqe.spread import SpreadEngine
from ..bankroll import BankrollManager, BankrollConfig
from ..behaveagent import BehaveAgentRuntime
from ..efficiency import EfficiencyTracker
from ..governance import GovernanceRuntime
from ..pnl import PnLStore
from ..persistence.repositories.bankroll_repository import BankrollEventRepository
from ..treasury import TreasuryRuntime

_SAFE_RUNTIME_EXCEPTIONS = (
    AttributeError,
    KeyError,
    OSError,
    RuntimeError,
    TypeError,
    ValueError,
)


_VALID_AGGRESSION_MODES = {"conservative", "balanced", "aggressive"}


def _sync_initial_treasury_aggression_mode(runtime: Any) -> None:
    """Reconcile persisted Command Center posture with Treasury's runtime override."""
    cc = getattr(runtime, "_cc", None)
    controls = getattr(cc, "controls", None)
    treasury = getattr(runtime, "_treasury", None)
    treasury_cfg = getattr(treasury, "cfg", None)
    meta = getattr(treasury_cfg, "meta", None)
    if controls is None or not isinstance(meta, dict):
        return

    load_status = getattr(cc, "_controls_load_status", {})
    reason_code = str(load_status.get("reasonCode") or "") if isinstance(load_status, dict) else ""
    control_mode = str(getattr(controls, "aggression_mode", "balanced") or "balanced").lower()
    configured_mode = str(meta.get("aggression_mode_override") or "").strip().lower()

    if reason_code == "controls_loaded" and control_mode in _VALID_AGGRESSION_MODES:
        meta["aggression_mode_override"] = control_mode
        return
    if reason_code != "controls_missing_defaults_loaded":
        return

    selected = configured_mode if configured_mode in _VALID_AGGRESSION_MODES else control_mode
    if selected not in _VALID_AGGRESSION_MODES:
        selected = "balanced"
    controls.aggression_mode = selected
    meta["aggression_mode_override"] = selected


def initialize_execution_support_stack(runtime: Any, cfg: Any, data_dir: str) -> None:
    """Initialize execution-support overlays on an existing RuntimeBundle.

    This is intentionally non-hot-path constructor logic. It preserves the
    existing RuntimeBundle attribute contract while reducing constructor
    concentration in runtime_legacy.py.
    """

    runtime._pnl = PnLStore(os.path.join(data_dir, f"pnl_{cfg.chain.name}.sqlite"))

    runtime._executor_version_checked = False
    runtime._executor_abi_version = None
    runtime._executor_impl_version = None
    runtime._executor_version_error = None

    max_borrow = int(cfg.safety.max_borrow_amount or "0")
    base_override = int(getattr(cfg.execution, "base_borrow_amount", "0") or "0")
    runtime._bankroll_history_repo = (
        BankrollEventRepository(runtime._db, chain=cfg.chain.name)
        if getattr(runtime, "_db", None) is not None
        else None
    )
    runtime._bankroll = BankrollManager(
        BankrollConfig(
            auto_reinvest_enabled=bool(getattr(cfg.execution, "auto_reinvest_enabled", False)),
            reinvest_rate_pct=int(getattr(cfg.execution, "reinvest_rate", 0)),
            max_borrow_amount_wei=max_borrow,
            base_borrow_amount_wei=base_override,
            reinvest_asset_address=str(getattr(cfg.execution, "unit_token_address", "") or "").strip().lower(),
            kelly_enabled=bool(getattr(cfg.execution, "kelly_enabled", False)),
            kelly_window=int(getattr(cfg.execution, "kelly_window", 50) or 50),
            kelly_min_history=int(getattr(cfg.execution, "kelly_min_history", 20) or 20),
            kelly_cap_fraction=float(getattr(cfg.execution, "kelly_cap_fraction", 0.75) or 0.75),
            kelly_min_fraction=float(getattr(cfg.execution, "kelly_min_fraction", 0.05) or 0.05),
            volatility_downscale=float(
                getattr(cfg.execution, "volatility_downscale", 0.35) or 0.35
            ),
        ),
        state_path=os.path.join(data_dir, "state", f"bankroll_{cfg.chain.name}.json"),
        history_repo=runtime._bankroll_history_repo,
        capital_event_repo=getattr(runtime, "_capital_event_repo", None),
    )
    runtime._eff = EfficiencyTracker(window=50)

    runtime._blockspace = BlockspaceIntel()

    try:
        runtime._quicksight = QuickSightAnalyticsRuntime(
            cfg=getattr(cfg.execution, "analytics", None), pnl_store=runtime._pnl
        )
    except _SAFE_RUNTIME_EXCEPTIONS:
        runtime._quicksight = None

    runtime._feature_bus = SharedFeatureBus()

    try:
        runtime._spread_engine = SpreadEngine(cfg=getattr(cfg.execution, "spread", None))
    except _SAFE_RUNTIME_EXCEPTIONS:
        runtime._spread_engine = SpreadEngine(cfg=None)
    runtime._spread_opps = []
    runtime._spread_last = {}

    try:
        perf_path = os.path.join(data_dir, "rl", f"agent_perf_{cfg.chain.name}.json")
        runtime._agent_perf = AgentPerformanceTracker(path=perf_path)
        runtime._consensus = AgentConsensusEngine(
            cfg=getattr(cfg.execution, "consensus", None), tracker=runtime._agent_perf
        )
    except _SAFE_RUNTIME_EXCEPTIONS:
        runtime._agent_perf = None
        runtime._consensus = AgentConsensusEngine(cfg=None, tracker=None)

    runtime._consensus_last = {}

    try:
        runtime._behave = BehaveAgentRuntime(
            cfg=getattr(cfg.execution, "behaveagent", None), data_dir=data_dir
        )
    except _SAFE_RUNTIME_EXCEPTIONS:
        runtime._behave = None

    try:
        runtime._treasury = TreasuryRuntime(
            cfg=getattr(cfg.execution, "treasury", None),
            data_dir=data_dir,
            db=runtime._db,
            chain=cfg.chain.name,
            capital_event_repo=getattr(runtime, "_capital_event_repo", None),
        )
    except _SAFE_RUNTIME_EXCEPTIONS:
        runtime._treasury = None
    _sync_initial_treasury_aggression_mode(runtime)
    treasury_cfg = getattr(getattr(runtime, "_treasury", None), "cfg", None)
    treasury_meta = getattr(treasury_cfg, "meta", None)
    if isinstance(treasury_meta, dict):
        controls = getattr(getattr(runtime, "_cc", None), "controls", None)
        if controls is not None and hasattr(controls, "auto_reinvest_enabled"):
            runtime._bankroll.apply_overrides(
                auto_reinvest_enabled=bool(getattr(controls, "auto_reinvest_enabled", False))
            )
        cfg.execution.auto_reinvest_enabled = bool(runtime._bankroll.cfg.auto_reinvest_enabled)
        treasury_meta["auto_reinvest_enabled"] = bool(runtime._bankroll.cfg.auto_reinvest_enabled)
        treasury_meta["reinvest_rate_pct"] = int(runtime._bankroll.cfg.reinvest_rate_pct)


    try:
        runtime._gov = GovernanceRuntime(
            cfg=getattr(cfg.execution, "governance", None), data_dir=data_dir
        )
    except _SAFE_RUNTIME_EXCEPTIONS:
        runtime._gov = None

    try:
        runtime._orchestrator = ExecutionOrchestrator(
            allow_live=(not bool(getattr(cfg.execution, "dry_run", True)))
        )
    except _SAFE_RUNTIME_EXCEPTIONS:
        runtime._orchestrator = None

    try:
        runtime._agent_hub = AgentHub(data_dir=data_dir)
        runtime._agent_hub_last = {}
    except _SAFE_RUNTIME_EXCEPTIONS:
        runtime._agent_hub = None
        runtime._agent_hub_last = {}
