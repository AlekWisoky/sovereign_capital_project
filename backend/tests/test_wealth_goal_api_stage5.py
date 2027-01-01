from fastapi import FastAPI
from fastapi.testclient import TestClient

from victor_ai_bot.api_routes.wealth import router as wealth_router
from victor_ai_bot.runtime_services.wealth_goal_service import WealthGoalService
from victor_ai_bot.treasury.config import ProfitGoal


class _TreasuryCfg:
    def __init__(self):
        self.goal = ProfitGoal(target_return_percentage=8.0, time_horizon_seconds=14 * 86400, risk_tolerance='moderate', max_drawdown_pct=12.0, capital_commitment_pct=35.0)


class _Treasury:
    def __init__(self):
        self.cfg = _TreasuryCfg()

    def snapshot(self):
        return {'aggressiveness': {'current_return_pct': 4.5}}

    def _save_goal(self):
        return None


class _Runtime:
    def __init__(self, tmpdir: str):
        self._treasury = _Treasury()
        self._wealth_goal_service = WealthGoalService(data_dir=tmpdir, chain='ethereum')
        self._bankroll = type("Bankroll", (), {"state": type("State", (), {
            "realized_pnl_usd": 4.5, "last_settled_receipt_id": "receipt-api"
        })()})()
        self._cc = None

    def capital_engine_state(self):
        return {"capital_engine": {"estimated_capital_usd": 100.0}}

    def drawdown_state(self):
        return {'drawdownPct': 1.25, 'hardStop': {'active': False}}

    def kill_switch_state(self):
        return {'suppressions': {}}

    def fund_summary_state(self):
        return {'fundStage': 'staging', 'riskPosture': 'balanced'}


def test_wealth_goal_endpoint_returns_canonical_state(tmp_path):
    app = FastAPI()
    app.include_router(wealth_router)
    app.state.runtime = _Runtime(str(tmp_path))
    client = TestClient(app)
    res = client.get('/api/wealth/goal')
    assert res.status_code == 200
    body = res.json()
    assert body['ok'] is True
    assert body['state']['progressPct'] > 0
    assert 'explanation' in body
    assert 'history' in body
    assert body['recommendation']['target_return_pct'] >= 8.0


class _RuntimeNoTreasury:
    def __init__(self):
        self._treasury = None
        self._wealth_goal_service = None
        self._cc = None


def test_wealth_goal_endpoint_is_canonical_when_treasury_disabled() -> None:
    app = FastAPI()
    app.include_router(wealth_router)
    app.state.runtime = _RuntimeNoTreasury()
    client = TestClient(app)
    res = client.get('/api/wealth/goal')
    body = res.json()
    assert res.status_code == 200
    assert body['ok'] is False
    assert body['status'] == 'unavailable'
    assert body['reason_code'] == 'treasury_disabled'
    assert body['error'] == 'treasury_disabled'
    assert body['enabled'] is False



def test_wealth_goal_endpoint_does_not_progress_without_settlement_evidence(tmp_path):
    runtime = _Runtime(str(tmp_path))
    runtime._bankroll.state.last_settled_receipt_id = ""
    runtime._bankroll.state.realized_pnl_usd = 80.0
    app = FastAPI()
    app.include_router(wealth_router)
    app.state.runtime = runtime
    response = TestClient(app).get("/api/wealth/goal")
    body = response.json()
    assert body["ok"] is True
    assert body["state"]["progressPct"] == 0.0
    assert body["state"]["currentReturnPct"] == 0.0
    assert body["state"]["nextGoalAllowed"] is False
    assert "settled_usd_pnl_unavailable" in body["state"]["nextGoalBlockedReasons"]


def test_wealth_goal_state_reports_unavailable_when_persistence_fails(tmp_path, monkeypatch):
    runtime = _Runtime(str(tmp_path))
    runtime._bankroll.state.realized_pnl_usd = 1.0
    runtime._wealth_goal_service._save_json = lambda path, payload: False
    state = runtime._wealth_goal_service.state(runtime)
    assert state["ok"] is False
    assert state["reason_code"] == "wealth_goal_state_persistence_failed"


def test_wealth_goal_history_failure_does_not_unlock_goal_progression(tmp_path):
    runtime = _Runtime(str(tmp_path))
    runtime._bankroll.state.realized_pnl_usd = 10.0
    runtime._wealth_goal_service._save_json = lambda path, payload: False
    state = runtime._wealth_goal_service.state(runtime)
    assert state["ok"] is False
    assert state["reason_code"] == "wealth_goal_history_persistence_failed"
    assert runtime._wealth_goal_service._history == []
