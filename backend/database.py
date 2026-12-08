# database.py (MODIFIED — added car customization defaults & normalization)
"""
database.py
-----------
Database layer storing user profiles, vehicle stats, car customization options,
level progression, lifetime earnings, and global/level/daily leaderboards with
atomic JSON persistence so state survives server restarts while remaining fast in memory.
"""

import datetime
import json
import os
import tempfile
import threading

_STORE_LOCK = threading.Lock()
_DATA_DIR = os.path.dirname(os.path.abspath(__file__))
_PERSISTENCE_FILE = os.path.join(_DATA_DIR, "data_store.json")

# Central in-memory storage structures
USERS_DB = {}
LEVEL_LEADERBOARDS = {i: [] for i in range(1, 1301)}
for _lvl in range(1, 1301):
    LEVEL_LEADERBOARDS[10000 + _lvl] = []
DAILY_LEADERBOARD = []

REWARD_STATE = {
    "last_daily_date": str(datetime.date.today()),
    "last_weekly_period": datetime.date.today().isocalendar()[:2],
    "recent_payouts": {},
}

CAMPAIGN_BASE_COINS = {
    25: 10,
    50: 20,
    75: 30,
    100: 40,
    150: 60,
    200: 80,
}

LEADERBOARD_REWARD_TIERS = [
    (1, 1, 100),
    (2, 10, 50),
    (11, 20, 45),
    (21, 30, 30),
    (31, 40, 25),
    (41, 50, 20),
    (51, 60, 15),
    (61, 70, 12),
    (71, 80, 10),
    (81, 90, 8),
    (91, 100, 5),
]

# Unified specification for all vehicle stats (single source of truth)
DEFAULT_STAT_SPECS = {
    "topSpeed":     {"default": 5.0,   "min": 2.0,   "max": 50.0,  "step": 0.1},
    "acceleration": {"default": 0.03,  "min": 0.01,  "max": 0.30,  "step": 0.01},
    "brake":        {"default": 0.04,  "min": 0.01,  "max": 0.50,  "step": 0.01},
    "turning":      {"default": 0.025, "min": 0.001, "max": 0.5,   "step": 0.001},
    "drift":        {"default": 0.50,  "min": 0.10,  "max": 1.00,  "step": 0.01},
    "reverse":      {"default": 1.0,   "min": 0.5,   "max": 20.0,  "step": 0.01},
    "friction":     {"default": 0.975, "min": 0.850, "max": 0.999, "step": 0.01},
}

DEFAULT_CUSTOMIZATION = {
    "spoiler": "gt",
    "rimStyle": "sport",
    "headlightTint": "#fef08a",
    "underglow": "none",
}

DEFAULT_USER_PREFS = {
    "coins": 100,
    "lifetime_earnings": 0,
    "completed_levels": [],
    "completed_night_levels": [],
    "control_pos": {"bottom": 24, "left": 24},
    "customization": DEFAULT_CUSTOMIZATION,
    "bgm_volume": 0.8,
    "sfx_volume": 1.0,
    "bgm_enabled": True,
    "sfx_enabled": True,
}


def _clone_default_pref(val):
    if isinstance(val, dict):
        return {k: _clone_default_pref(v) for k, v in val.items()}
    if isinstance(val, list):
        return [_clone_default_pref(v) for v in val]
    return val


def _build_default_stats() -> dict:
    """Builds a fresh stats dictionary from DEFAULT_STAT_SPECS."""
    return {
        name: {
            "unlocked": spec["default"],
            "current": spec["default"],
            "min": spec["min"],
            "max": spec["max"],
            "step": spec["step"],
        }
        for name, spec in DEFAULT_STAT_SPECS.items()
    }


def _normalize_stats(raw_stats: dict | None) -> dict:
    """Normalizes every stat against DEFAULT_STAT_SPECS without special-case branching."""
    source = raw_stats if isinstance(raw_stats, dict) else {}
    normalized = {}
    for name, spec in DEFAULT_STAT_SPECS.items():
        entry = source.get(name)
        if not isinstance(entry, dict):
            entry = {}
        min_v = spec["min"]
        max_v = spec["max"]
        step_v = spec["step"]
        default_v = spec["default"]

        unlocked = float(entry.get("unlocked", default_v))
        unlocked = max(min_v, min(max_v, unlocked))

        current = float(entry.get("current", unlocked))
        current = max(min_v, min(unlocked, current))

        normalized[name] = {
            "unlocked": unlocked,
            "current": current,
            "min": min_v,
            "max": max_v,
            "step": step_v,
        }
    return normalized


def _normalize_customization(raw_custom: dict | None) -> dict:
    """Normalizes car modification options with safe defaults."""
    source = raw_custom if isinstance(raw_custom, dict) else {}
    valid_spoilers = {"none", "gt", "wing"}
    valid_rims = {"sport", "mesh", "turbo"}
    valid_underglow = {"none", "blue", "amber", "cyan", "crimson"}

    spoiler = str(source.get("spoiler", DEFAULT_CUSTOMIZATION["spoiler"]))
    if spoiler not in valid_spoilers:
        spoiler = DEFAULT_CUSTOMIZATION["spoiler"]

    rim_style = str(source.get("rimStyle", DEFAULT_CUSTOMIZATION["rimStyle"]))
    if rim_style not in valid_rims:
        rim_style = DEFAULT_CUSTOMIZATION["rimStyle"]

    tint = str(source.get("headlightTint", DEFAULT_CUSTOMIZATION["headlightTint"]))
    if not (len(tint) == 7 and tint.startswith("#")):
        tint = DEFAULT_CUSTOMIZATION["headlightTint"]

    underglow = str(source.get("underglow", DEFAULT_CUSTOMIZATION["underglow"]))
    if underglow not in valid_underglow:
        underglow = DEFAULT_CUSTOMIZATION["underglow"]

    return {
        "spoiler": spoiler,
        "rimStyle": rim_style,
        "headlightTint": tint,
        "underglow": underglow,
    }


def _normalize_user_record(user: dict) -> dict:
    """Ensures all required user fields and stat bounds are consistent."""
    for key, default_val in DEFAULT_USER_PREFS.items():
        if key not in user or user[key] is None:
            user[key] = _clone_default_pref(default_val)
    user["stats"] = _normalize_stats(user.get("stats"))
    user["customization"] = _normalize_customization(user.get("customization"))
    return user


def _write_json_atomic(path: str, payload: dict):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".db_tmp_", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2)
        os.replace(tmp_path, path)
    except Exception:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        raise


def _save_locked():
    """Persists state to disk assuming _STORE_LOCK is already held."""
    try:
        weekly_period = REWARD_STATE.get("last_weekly_period", datetime.date.today().isocalendar()[:2])
        payload = {
            "users": USERS_DB,
            "level_leaderboards": {str(k): v for k, v in LEVEL_LEADERBOARDS.items() if v},
            "daily_leaderboard": DAILY_LEADERBOARD,
            "reward_state": {
                "last_daily_date": REWARD_STATE.get("last_daily_date", str(datetime.date.today())),
                "last_weekly_period": list(weekly_period),
                "recent_payouts": REWARD_STATE.get("recent_payouts", {}),
            },
        }
        _write_json_atomic(_PERSISTENCE_FILE, payload)
    except Exception as exc:
        print(f"[DB PERSISTENCE] Warning: could not save state: {exc}")


def save_database_state():
    """Atomically persists users, leaderboards, and reward state to disk."""
    with _STORE_LOCK:
        _save_locked()


def load_database_state():
    """Loads persisted state from disk into memory if available."""
    with _STORE_LOCK:
        if not os.path.exists(_PERSISTENCE_FILE):
            return
        try:
            with open(_PERSISTENCE_FILE, "r", encoding="utf-8") as f:
                payload = json.load(f)
            if not isinstance(payload, dict):
                return

            loaded_users = payload.get("users")
            if isinstance(loaded_users, dict):
                USERS_DB.clear()
                for uname, udata in loaded_users.items():
                    if isinstance(udata, dict):
                        USERS_DB[uname] = _normalize_user_record(udata)

            loaded_level_lbs = payload.get("level_leaderboards")
            if isinstance(loaded_level_lbs, dict):
                for k_str, entries in loaded_level_lbs.items():
                    try:
                        k_int = int(k_str)
                    except (ValueError, TypeError):
                        continue
                    if k_int in LEVEL_LEADERBOARDS and isinstance(entries, list):
                        LEVEL_LEADERBOARDS[k_int] = entries[:100]

            loaded_daily = payload.get("daily_leaderboard")
            if isinstance(loaded_daily, list):
                DAILY_LEADERBOARD.clear()
                DAILY_LEADERBOARD.extend(loaded_daily[:100])

            loaded_reward = payload.get("reward_state")
            if isinstance(loaded_reward, dict):
                if loaded_reward.get("last_daily_date"):
                    REWARD_STATE["last_daily_date"] = str(loaded_reward["last_daily_date"])
                wk = loaded_reward.get("last_weekly_period")
                if isinstance(wk, (list, tuple)) and len(wk) == 2:
                    REWARD_STATE["last_weekly_period"] = (int(wk[0]), int(wk[1]))
                payouts = loaded_reward.get("recent_payouts")
                if isinstance(payouts, dict):
                    REWARD_STATE["recent_payouts"] = payouts
        except Exception as exc:
            print(f"[DB PERSISTENCE] Warning: could not load state: {exc}")


def get_leaderboard_reward_for_rank(rank: int) -> int:
    """Returns coin reward for ranks 1..100, or 0 outside top 100."""
    for start_r, end_r, reward in LEADERBOARD_REWARD_TIERS:
        if start_r <= rank <= end_r:
            return reward
    return 0


def get_campaign_coin_reward(grid_size: int, is_night_drive: bool = False) -> int:
    """Returns first-clear coin reward for standard campaign or night drive (2x)."""
    base = CAMPAIGN_BASE_COINS.get(int(grid_size), 10)
    return base * 2 if is_night_drive else base


def credit_user_coins(username: str, amount: int, count_as_earning: bool = True):
    """Credits or deducts coins for a user and persists state."""
    with _STORE_LOCK:
        if username not in USERS_DB:
            return
        user = USERS_DB[username]
        user.setdefault("coins", 100)
        user.setdefault("lifetime_earnings", 0)
        if amount >= 0:
            user["coins"] += amount
            if count_as_earning and amount > 0:
                user["lifetime_earnings"] += amount
        else:
            user["coins"] = max(0, user["coins"] + amount)
        _save_locked()


def get_or_create_user(username: str, password: str, color: str = "#3b82f6") -> dict:
    """Retrieves an existing normalized user or creates a new user with default stats."""
    with _STORE_LOCK:
        if username not in USERS_DB:
            USERS_DB[username] = _normalize_user_record({
                "password": password,
                "color": color,
                "stats": _build_default_stats(),
                "customization": _clone_default_pref(DEFAULT_CUSTOMIZATION),
            })
            _save_locked()
        else:
            _normalize_user_record(USERS_DB[username])
        return USERS_DB[username]


load_database_state()
