from __future__ import annotations

import hashlib
import json
import math
import os
import threading
import time
from dataclasses import asdict, dataclass
from typing import Any, Dict, Mapping, Tuple

ACTIONS: Tuple[str, ...] = ("WAIT", "DEFEND", "SEEK_OPP", "INCREASE_RISK", "DECREASE_RISK", "EXECUTE")
REWARD_CAP_BPS = 500.0


def _bucket(value: float, edges: tuple[float, ...], labels: tuple[str, ...]) -> str:
    for edge, label in zip(edges, labels):
        if value < edge:
            return label
    return labels[-1]


def _text(context: Mapping[str, Any], key: str) -> str:
    value = context.get(key)
    return str(value).strip() if value not in (None, "") else ""


@dataclass(frozen=True)
class OmarRecommendation:
    state_key: str
    action: str
    confidence: float
    veto: bool
    size_mult: float
    gas_mode: str
    trained: bool
    observations: int
    reason: str

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


class OmarRealLearner:
    """Persistent family-aware contextual bandit backed by an idempotent outcome ledger."""

    def __init__(
        self, *, path: str, alpha: float = 0.12, epsilon: float = 0.0, min_observations: int = 20
    ) -> None:
        self.path = path
        self.alpha = max(0.001, min(1.0, float(alpha)))
        self.epsilon = max(0.0, min(0.25, float(epsilon)))
        self.min_observations = max(1, int(min_observations))
        self.q: Dict[str, Dict[str, float]] = {}
        self.n: Dict[str, int] = {}
        self._action_n: Dict[str, Dict[str, int]] = {}
        self._action_successes: Dict[str, Dict[str, int]] = {}
        self._observed_outcome_ids: set[str] = set()
        self.total_observations = 0
        self.last_recommendation: Dict[str, Any] = {}
        self.last_persistence_error = ""
        self._lock = threading.RLock()
        self._load()

    @staticmethod
    def state_key(context: Mapping[str, Any]) -> str:
        intent_value = context.get("operator_intent")
        intent: Mapping[str, Any] = intent_value if isinstance(intent_value, Mapping) else {}
        aggression = str(
            context.get("aggression_mode") or intent.get("aggression_mode") or "balanced"
        ).lower()
        risk = float(context.get("risk_multiplier") or intent.get("risk_multiplier") or 1.0)
        cap = str(context.get("capital_authority_status") or "unknown").lower()
        fresh = str(context.get("capital_authority_freshness") or "unknown").lower()
        family = str(context.get("strategy_family") or "unknown").strip().lower().replace("-", "_")
        chain = str(context.get("chain") or "unknown").strip().lower()
        regime = str(context.get("market_regime") or "unknown").strip().lower()
        return "|".join(
            (
                chain,
                family,
                regime,
                _bucket(
                    float(context.get("margin_ratio") or 0.0),
                    (0.0, .0005, .001, .002),
                    ("m_neg", "m_tiny", "m_low", "m_mid", "m_hi"),
                ),
                _bucket(
                    float(context.get("gas_ratio") or 0.0),
                    (.0002, .0005, .001),
                    ("g_vlow", "g_low", "g_mid", "g_hi"),
                ),
                _bucket(
                    float(context.get("p_success") or 0.0),
                    (.70, .80, .90),
                    ("p_low", "p_mid", "p_high", "p_very_high"),
                ),
                _bucket(
                    float(context.get("drawdown_pct") or 0.0),
                    (2.0, 5.0, 8.0),
                    ("dd_low", "dd_mid", "dd_high", "dd_critical"),
                ),
                aggression,
                _bucket(risk, (.34, .67, .99), ("risk_min", "risk_low", "risk_mid", "risk_full")),
                cap,
                fresh,
            )
        )

    def _ensure(self, key: str) -> None:
        if key not in self.q:
            self.q[key] = {action: 0.0 for action in ACTIONS}
            self.n[key] = 0
            self._action_n[key] = {action: 0 for action in ACTIONS}
            self._action_successes[key] = {action: 0 for action in ACTIONS}
        else:
            self._action_n.setdefault(key, {action: 0 for action in ACTIONS})
            self._action_successes.setdefault(key, {action: 0 for action in ACTIONS})

    def _apply_event(self, event: Mapping[str, Any]) -> bool:
        state_key = str(event.get("state_key") or "").strip()
        action = str(event.get("action") or "").strip()
        raw_reward = event.get("reward_bps")
        if raw_reward is None:
            return False
        try:
            reward = float(raw_reward)
        except (TypeError, ValueError, OverflowError):
            return False
        if not state_key or action not in ACTIONS or not math.isfinite(reward):
            return False
        self._ensure(state_key)
        old = float(self.q[state_key].get(action, 0.0))
        bounded = max(-REWARD_CAP_BPS, min(REWARD_CAP_BPS, reward))
        self.q[state_key][action] = old + self.alpha * (bounded - old)
        self.n[state_key] = int(self.n.get(state_key, 0)) + 1
        self._action_n[state_key][action] = int(self._action_n[state_key].get(action, 0)) + 1
        if bool(event.get("ok", False)):
            self._action_successes[state_key][action] = (
                int(self._action_successes[state_key].get(action, 0)) + 1
            )
        self.total_observations += 1
        outcome_id = str(event.get("outcome_id") or "").strip()
        if outcome_id:
            self._observed_outcome_ids.add(outcome_id)
        return True

    @staticmethod
    def _wilson_lower_bound(successes: int, observations: int) -> float:
        if observations <= 0:
            return 0.0
        z = 1.96
        n = float(observations)
        p = max(0.0, min(1.0, float(successes) / n))
        denominator = 1.0 + (z * z / n)
        centre = p + (z * z / (2.0 * n))
        margin = z * math.sqrt((p * (1.0 - p) / n) + (z * z / (4.0 * n * n)))
        return max(0.0, min(1.0, (centre - margin) / denominator))

    def recommend(self, context: Mapping[str, Any]) -> OmarRecommendation:
        with self._lock:
            key = self.state_key(context)
            self._ensure(key)
            observations = int(self.n[key])
            minimum_action_observations = max(1, self.min_observations // 2)
            eligible_actions = [
                action
                for action in ACTIONS
                if int(self._action_n[key].get(action, 0)) >= minimum_action_observations
            ]
            if observations < self.min_observations or not eligible_actions:
                rec = OmarRecommendation(
                    key, "OBSERVE", 0.0, False, 1.0, "standard", False, observations,
                    "insufficient_independent_action_outcomes",
                )
            else:
                mode = str(context.get("learning_mode") or "").strip().lower()
                live_authority = bool(context.get("live_authority_active", False))
                explore = self.epsilon if mode in {"shadow", "simulation"} and not live_authority else 0.0
                seed = str(context.get("exploration_seed") or key)
                digest = hashlib.sha256(
                    f"omar-explore:{seed}:{key}:{observations}".encode("utf-8")
                ).digest()
                draw = int.from_bytes(digest[:8], "big") / float(2**64)
                if explore > 0.0 and draw < explore:
                    pick_digest = hashlib.sha256(
                        f"omar-pick:{seed}:{key}:{observations}".encode("utf-8")
                    ).digest()
                    action = ACTIONS[int.from_bytes(pick_digest[:8], "big") % len(ACTIONS)]
                    reason = "shadow_exploration"
                else:
                    action = sorted(
                        ((action, self.q[key][action]) for action in eligible_actions),
                        key=lambda item: (-item[1], item[0]),
                    )[0][0]
                    reason = "learned_policy"
                action_n = int(self._action_n[key].get(action, 0))
                action_successes = int(self._action_successes[key].get(action, 0))
                confidence = self._wilson_lower_bound(action_successes, action_n)
                if action in {"WAIT", "DEFEND"}:
                    rec = OmarRecommendation(key, action, confidence, True, 0.0, "standard", True, observations, "learned_defensive_action" if reason == "learned_policy" else reason)
                elif action == "DECREASE_RISK":
                    rec = OmarRecommendation(key, action, confidence, False, 0.75, "standard", True, observations, "learned_size_reduction" if reason == "learned_policy" else reason)
                elif action == "SEEK_OPP":
                    rec = OmarRecommendation(key, action, confidence, False, 1.0, "fast", True, observations, "learned_opportunity_action" if reason == "learned_policy" else reason)
                else:
                    rec = OmarRecommendation(key, action, confidence, False, 1.0, "standard", True, observations, "learned_execution_action" if reason == "learned_policy" else reason)
            self.last_recommendation = rec.to_dict()
            return rec

    def observe(
        self, *, state_key: str, action: str, reward: float, outcome: Mapping[str, Any]
    ) -> Dict[str, Any]:
        with self._lock:
            outcome_row = dict(outcome or {})
            outcome_id = str(outcome_row.get("outcome_id") or "").strip()
            receipt_id = str(outcome_row.get("receipt_id") or "").strip()
            if not state_key or action not in ACTIONS:
                return {"ok": False, "learned": False, "reason": "invalid_real_learning_transition"}
            if not outcome_id or not receipt_id:
                return {"ok": False, "learned": False, "reason": "learning_outcome_identity_missing"}
            if outcome_id in self._observed_outcome_ids:
                return {
                    "ok": True,
                    "learned": False,
                    "duplicate": True,
                    "reason": "duplicate_outcome_id",
                    "outcome_id": outcome_id,
                    "observations": self.total_observations,
                }
            try:
                reward_value = float(reward)
            except (TypeError, ValueError, OverflowError):
                return {"ok": False, "learned": False, "reason": "invalid_learning_reward"}
            if not math.isfinite(reward_value):
                return {"ok": False, "learned": False, "reason": "invalid_learning_reward"}
            bounded_reward = max(-REWARD_CAP_BPS, min(REWARD_CAP_BPS, reward_value))
            event = {
                "event": "omar_real_outcome",
                "ts_ms": int(time.time() * 1000),
                "state_key": str(state_key),
                "action": str(action),
                "reward_bps": bounded_reward,
                "outcome_id": outcome_id,
                "receipt_id": receipt_id,
                "strategy_family": str(outcome_row.get("strategy_family") or ""),
                "strategy_id": str(outcome_row.get("strategy_id") or ""),
                "ok": bool(outcome_row.get("ok", False)),
                "outcome": outcome_row,
            }
            if not self._append_event(event):
                self.last_persistence_error = "learning_ledger_write_failed"
                return {
                    "ok": False,
                    "learned": False,
                    "reason": self.last_persistence_error,
                    "outcome_id": outcome_id,
                }
            self._apply_event(event)
            if not self.save():
                self.last_persistence_error = "learning_policy_persistence_failed"
                return {
                    "ok": False,
                    "learned": False,
                    "reason": self.last_persistence_error,
                    "outcome_id": outcome_id,
                    "ledger_durable": True,
                }
            self.last_persistence_error = ""
            return {
                "ok": True,
                "learned": True,
                "state_key": state_key,
                "action": action,
                "reward_bps": bounded_reward,
                "observations": self.total_observations,
                "state_observations": self.n[state_key],
                "outcome_id": outcome_id,
                "receipt_id": receipt_id,
            }

    def summary(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "enabled": True,
                "states": len(self.q),
                "total_observations": self.total_observations,
                "observed_outcomes": len(self._observed_outcome_ids),
                "min_observations": self.min_observations,
                "alpha": self.alpha,
                "epsilon": self.epsilon,
                "last_persistence_error": self.last_persistence_error,
                "last_recommendation": dict(self.last_recommendation),
            }

    def save(self) -> bool:
        with self._lock:
            tmp = self.path + ".tmp"
            try:
                directory = os.path.dirname(self.path)
                if directory:
                    os.makedirs(directory, exist_ok=True)
                payload = {
                    "v": 2,
                    "alpha": self.alpha,
                    "epsilon": self.epsilon,
                    "min_observations": self.min_observations,
                    "total_observations": self.total_observations,
                    "q": self.q,
                    "n": self.n,
                    "action_n": self._action_n,
                    "action_successes": self._action_successes,
                    "observed_outcome_ids": sorted(self._observed_outcome_ids),
                }
                with open(tmp, "w", encoding="utf-8") as handle:
                    json.dump(payload, handle, sort_keys=True)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(tmp, self.path)
                return True
            except (OSError, TypeError, ValueError):
                try:
                    if os.path.exists(tmp):
                        os.unlink(tmp)
                except OSError:
                    pass
                return False

    def _append_event(self, payload: Mapping[str, Any]) -> bool:
        try:
            path = self.path + ".jsonl"
            directory = os.path.dirname(path)
            if directory:
                os.makedirs(directory, exist_ok=True)
            with open(path, "a", encoding="utf-8") as handle:
                handle.write(json.dumps(dict(payload), sort_keys=True) + "\n")
                handle.flush()
                os.fsync(handle.fileno())
            return True
        except (OSError, TypeError, ValueError):
            return False

    def _read_policy_payload(self) -> Dict[str, Any]:
        try:
            if not os.path.exists(self.path):
                return {}
            with open(self.path, "r", encoding="utf-8") as handle:
                payload = json.load(handle)
            if isinstance(payload, dict) and int(payload.get("v", 0)) in {1, 2}:
                return payload
        except (OSError, TypeError, ValueError, json.JSONDecodeError):
            return {}
        return {}

    def _load_policy_snapshot(self, payload: Mapping[str, Any]) -> None:
        # Version 1 rewards were absolute USD, not return basis points.
        if int(payload.get("v", 0)) != 2:
            return
        self.total_observations = max(0, int(payload.get("total_observations", 0) or 0))
        raw_q = payload.get("q")
        if isinstance(raw_q, dict):
            self.q = {
                str(key): {action: float(values.get(action, 0.0)) for action in ACTIONS}
                for key, values in raw_q.items()
                if isinstance(values, dict)
            }
        raw_n = payload.get("n")
        if isinstance(raw_n, dict):
            self.n = {str(key): max(0, int(value)) for key, value in raw_n.items()}
        for key in self.q:
            self._ensure(key)
        self._load_action_counts(payload)
        self._observed_outcome_ids = {
            str(value).strip()
            for value in list(payload.get("observed_outcome_ids") or [])
            if str(value).strip()
        }

    def _load_action_counts(self, payload: Mapping[str, Any]) -> None:
        raw_action_n = payload.get("action_n")
        raw_successes = payload.get("action_successes")
        if isinstance(raw_action_n, dict):
            self._action_n.update(
                {
                    str(key): {action: max(0, int(values.get(action, 0))) for action in ACTIONS}
                    for key, values in raw_action_n.items()
                    if isinstance(values, dict)
                }
            )
        if isinstance(raw_successes, dict):
            self._action_successes.update(
                {
                    str(key): {action: max(0, int(values.get(action, 0))) for action in ACTIONS}
                    for key, values in raw_successes.items()
                    if isinstance(values, dict)
                }
            )

    def _read_event_journal(self) -> list[dict[str, Any]]:
        events: list[dict[str, Any]] = []
        event_path = self.path + ".jsonl"
        try:
            if not os.path.exists(event_path):
                return events
            with open(event_path, "r", encoding="utf-8") as handle:
                for line in handle:
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(event, dict):
                        events.append(event)
        except OSError:
            return []
        return events

    def _replay_event_journal(self, events: list[dict[str, Any]]) -> None:
        # Replay only normalized, identity-bearing events. Legacy entries used
        # absolute-USD rewards and are not economically comparable.
        for event in events:
            outcome_id = str(event.get("outcome_id") or "").strip()
            if not outcome_id or "reward_bps" not in event:
                continue
            if outcome_id in self._observed_outcome_ids:
                continue
            self._apply_event(event)

    def _load(self) -> None:
        payload = self._read_policy_payload()
        self._load_policy_snapshot(payload)
        self._replay_event_journal(self._read_event_journal())
