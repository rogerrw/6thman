"""NBA data access.

Two providers share one interface:
  * LiveProvider  - stats.nba.com through the `nba_api` package, with an on-disk cache.
  * MockProvider  - deterministic generated data with the same columns, for offline
                    development and tests (NBA_DATA_MODE=mock).

Every function returns a pandas DataFrame whose column names match stats.nba.com,
so the agent and charts behave the same with either provider.
"""
from __future__ import annotations

import hashlib
import json
import time
import unicodedata
from functools import lru_cache
from typing import Any

import numpy as np
import pandas as pd
from nba_api.stats.static import players as static_players
from nba_api.stats.static import teams as static_teams

from . import config

SEASON_TYPES = {"Regular Season", "Playoffs", "Pre Season", "All Star", "PlayIn"}
PER_MODES = {"PerGame", "Totals", "Per36", "Per100Possessions", "Per48"}
MEASURE_TYPES = {"Base", "Advanced", "Misc", "Four Factors", "Scoring", "Opponent", "Usage", "Defense"}


class DataError(Exception):
    """A problem the agent should see and can react to (bad name, no data...)."""


# --------------------------------------------------------------------------- lookup helpers

def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return "".join(ch for ch in s.lower() if ch.isalnum() or ch == " ").strip()


def normalize_season(season: str | int | None) -> str:
    """Accept '2026-27', '2026-2027', '26-27', 2027 (season ending year) -> '2026-27'."""
    if season is None or season == "":
        return config.CURRENT_SEASON
    s = str(season).strip().replace("–", "-").replace("/", "-")
    if "-" in s:
        a, b = s.split("-", 1)
        a = int(a) if len(a) == 4 else 2000 + int(a)
        return f"{a}-{str(a + 1)[-2:]}"
    n = int(s)
    if n < 100:
        n += 2000
    return f"{n - 1}-{str(n)[-2:]}"


@lru_cache(maxsize=1)
def all_teams() -> pd.DataFrame:
    return pd.DataFrame(static_teams.get_teams())


def find_team(query: str) -> dict:
    q = _norm(query)
    df = all_teams()
    for _, t in df.iterrows():
        names = {_norm(t["full_name"]), _norm(t["nickname"]), _norm(t["city"]), _norm(t["abbreviation"])}
        if q in names:
            return {"id": int(t["id"]), "full_name": t["full_name"], "abbreviation": t["abbreviation"]}
    hits = df[df["full_name"].map(_norm).str.contains(q, regex=False)]
    if len(hits) == 1:
        t = hits.iloc[0]
        return {"id": int(t["id"]), "full_name": t["full_name"], "abbreviation": t["abbreviation"]}
    raise DataError(f"No unique NBA team matches '{query}'.")


# --------------------------------------------------------------------------- cache

class _DiskCache:
    def __init__(self) -> None:
        self.dir = config.CACHE_DIR
        self.dir.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str):
        return self.dir / (hashlib.sha1(key.encode()).hexdigest() + ".json")

    def get(self, key: str) -> pd.DataFrame | None:
        p = self._path(key)
        if p.exists() and time.time() - p.stat().st_mtime < config.CACHE_TTL_SECONDS:
            return pd.read_json(p, orient="split")
        return None

    def put(self, key: str, df: pd.DataFrame) -> None:
        df.to_json(self._path(key), orient="split", index=False)


# --------------------------------------------------------------------------- live provider

class LiveProvider:
    """stats.nba.com via nba_api. Calls are cached and lightly throttled."""

    _last_call = 0.0

    def __init__(self) -> None:
        self.cache = _DiskCache()

    def _call(self, endpoint_cls, frame: int = 0, **params: Any) -> pd.DataFrame:
        key = json.dumps([endpoint_cls.__name__, frame, params], sort_keys=True, default=str)
        cached = self.cache.get(key)
        if cached is not None:
            return cached
        wait = 0.6 - (time.time() - LiveProvider._last_call)  # be polite to stats.nba.com
        if wait > 0:
            time.sleep(wait)
        last_err: Exception | None = None
        for attempt in range(3):
            try:
                ep = endpoint_cls(**params, timeout=config.NBA_API_TIMEOUT, proxy=config.NBA_API_PROXY)
                LiveProvider._last_call = time.time()
                df = ep.get_data_frames()[frame]
                self.cache.put(key, df)
                return df
            except Exception as e:  # network errors, timeouts, JSON decode on block pages
                last_err = e
                time.sleep(1.5 * (attempt + 1))
        raise DataError(
            f"stats.nba.com request failed ({endpoint_cls.__name__}): {last_err}. "
            "The site often blocks cloud/VPN IPs; try from a home network or set NBA_API_PROXY."
        )

    # ---- endpoints
    def find_player(self, query: str) -> dict:
        q = _norm(query)
        hits = [p for p in static_players.get_players() if _norm(p["full_name"]) == q]
        if not hits:
            hits = [p for p in static_players.get_players() if q in _norm(p["full_name"])]
        if not hits:  # static list can miss brand-new players; fall back to the API
            from nba_api.stats.endpoints import commonallplayers

            df = self._call(commonallplayers.CommonAllPlayers, is_only_current_season=0)
            df = df[df["DISPLAY_FIRST_LAST"].map(_norm).str.contains(q, regex=False)]
            hits = [{"id": int(r.PERSON_ID), "full_name": r.DISPLAY_FIRST_LAST, "is_active": r.ROSTERSTATUS == 1}
                    for r in df.itertuples()]
        if not hits:
            raise DataError(f"No NBA player matches '{query}'.")
        if len(hits) > 1:
            active = [p for p in hits if p.get("is_active")]
            if len(active) == 1:
                hits = active
            elif len(hits) > 1 and not any(_norm(p["full_name"]) == q for p in hits):
                names = ", ".join(p["full_name"] for p in hits[:8])
                raise DataError(f"'{query}' is ambiguous: {names}. Ask the user which one.")
        p = hits[0]
        return {"id": int(p["id"]), "full_name": p["full_name"], "is_active": bool(p.get("is_active", True))}

    def league_player_stats(self, season, per_mode="PerGame", measure_type="Base",
                            season_type="Regular Season") -> pd.DataFrame:
        from nba_api.stats.endpoints import leaguedashplayerstats

        return self._call(
            leaguedashplayerstats.LeagueDashPlayerStats,
            season=season, per_mode_detailed=per_mode,
            measure_type_detailed_defense=measure_type, season_type_all_star=season_type,
        )

    def team_stats(self, season, per_mode="PerGame", measure_type="Base",
                   season_type="Regular Season") -> pd.DataFrame:
        from nba_api.stats.endpoints import leaguedashteamstats

        return self._call(
            leaguedashteamstats.LeagueDashTeamStats,
            season=season, per_mode_detailed=per_mode,
            measure_type_detailed_defense=measure_type, season_type_all_star=season_type,
        )

    def player_career(self, player_id: int, per_mode="PerGame") -> pd.DataFrame:
        from nba_api.stats.endpoints import playercareerstats

        pm = {"PerGame": "PerGame", "Totals": "Totals", "Per36": "Per36"}.get(per_mode, "PerGame")
        return self._call(playercareerstats.PlayerCareerStats, player_id=player_id, per_mode36=pm)

    def player_game_log(self, player_id: int, season, season_type="Regular Season") -> pd.DataFrame:
        from nba_api.stats.endpoints import playergamelog

        return self._call(playergamelog.PlayerGameLog, player_id=player_id, season=season,
                          season_type_all_star=season_type)

    def shot_chart(self, season, player_id: int = 0, team_id: int = 0,
                   season_type="Regular Season") -> pd.DataFrame:
        from nba_api.stats.endpoints import shotchartdetail

        return self._call(
            shotchartdetail.ShotChartDetail, frame=0,
            team_id=team_id, player_id=player_id, season_nullable=season,
            season_type_all_star=season_type, context_measure_simple="FGA",
        )


# --------------------------------------------------------------------------- mock provider

class MockProvider:
    """Plausible, deterministic fake data with real team/player names. Offline only."""

    def __init__(self) -> None:
        self._players = [p for p in static_players.get_active_players()][:480]
        teams = all_teams().sort_values("id").reset_index(drop=True)
        self._teams = teams

    def _rng(self, *key) -> np.random.Generator:
        return np.random.default_rng(int(hashlib.md5(repr(key).encode()).hexdigest()[:8], 16))

    def find_player(self, query: str) -> dict:
        q = _norm(query)
        hits = [p for p in static_players.get_players() if _norm(p["full_name"]) == q] or \
               [p for p in static_players.get_active_players() if q in _norm(p["full_name"])]
        if not hits:
            raise DataError(f"No NBA player matches '{query}'.")
        p = hits[0]
        return {"id": int(p["id"]), "full_name": p["full_name"], "is_active": bool(p["is_active"])}

    def _team_records(self, season) -> pd.DataFrame:
        rng = self._rng("teams", season)
        strength = rng.normal(0, 1, len(self._teams))
        gp = 82
        w = np.clip(np.round(41 + strength * 11), 12, 70).astype(int)
        return pd.DataFrame({
            "TEAM_ID": self._teams["id"], "TEAM_NAME": self._teams["full_name"],
            "GP": gp, "W": w, "L": gp - w, "W_PCT": (w / gp).round(3),
            "PLUS_MINUS": (strength * 4.5).round(1), "STRENGTH": strength,
        })

    def team_stats(self, season, per_mode="PerGame", measure_type="Base",
                   season_type="Regular Season") -> pd.DataFrame:
        t = self._team_records(season)
        rng = self._rng("teamstats", season)
        n = len(t)
        t["PTS"] = (114 + t["STRENGTH"] * 3 + rng.normal(0, 2, n)).round(1)
        t["REB"] = (44 + rng.normal(0, 1.8, n)).round(1)
        t["AST"] = (26 + rng.normal(0, 2, n)).round(1)
        t["FG_PCT"] = (0.47 + t["STRENGTH"] * 0.008 + rng.normal(0, 0.008, n)).round(3)
        t["FG3_PCT"] = (0.36 + rng.normal(0, 0.012, n)).round(3)
        t["FG3A"] = (37 + rng.normal(0, 4, n)).round(1)
        t["TOV"] = (13.5 + rng.normal(0, 1.2, n)).round(1)
        t["STL"] = (7.8 + rng.normal(0, 0.8, n)).round(1)
        t["BLK"] = (5 + rng.normal(0, 0.8, n)).round(1)
        return t.drop(columns="STRENGTH")

    def league_player_stats(self, season, per_mode="PerGame", measure_type="Base",
                            season_type="Regular Season") -> pd.DataFrame:
        teams = self._team_records(season).set_index("TEAM_ID")
        rng = self._rng("players", season)
        rows = []
        team_ids = list(teams.index)
        for i, p in enumerate(self._players):
            tid = team_ids[i % len(team_ids)]
            talent = rng.gamma(2.0, 1.0)
            gp = int(rng.integers(15, 83))
            mins = float(np.clip(10 + talent * 7 + rng.normal(0, 3), 6, 38))
            pts = max(1.0, mins * (0.35 + 0.12 * talent) + rng.normal(0, 2))
            pm = teams.loc[tid, "STRENGTH"] * 2.6 * mins / 30 + rng.normal(0, 1.6)
            w = int(round(gp * teams.loc[tid, "W_PCT"]))
            rows.append({
                "PLAYER_ID": p["id"], "PLAYER_NAME": p["full_name"], "TEAM_ID": int(tid),
                "TEAM_ABBREVIATION": self._abbr(tid), "AGE": int(rng.integers(19, 38)),
                "GP": gp, "W": w, "L": gp - w, "W_PCT": round(w / gp, 3), "MIN": round(mins, 1),
                "PTS": round(pts, 1), "REB": round(max(0.5, mins * 0.17 + rng.normal(0, 1.5)), 1),
                "AST": round(max(0.2, mins * 0.1 * rng.uniform(0.4, 2)), 1),
                "STL": round(abs(rng.normal(0.8, 0.35)), 1), "BLK": round(abs(rng.normal(0.5, 0.4)), 1),
                "TOV": round(abs(rng.normal(1.4, 0.6)), 1),
                "FG_PCT": round(float(np.clip(rng.normal(0.46, 0.05), 0.3, 0.7)), 3),
                "FG3_PCT": round(float(np.clip(rng.normal(0.35, 0.05), 0.15, 0.48)), 3),
                "FT_PCT": round(float(np.clip(rng.normal(0.78, 0.08), 0.45, 0.95)), 3),
                "PLUS_MINUS": round(pm, 1),
            })
        df = pd.DataFrame(rows)
        if per_mode == "Totals":
            for c in ["MIN", "PTS", "REB", "AST", "STL", "BLK", "TOV", "PLUS_MINUS"]:
                df[c] = (df[c] * df["GP"]).round(0)
        return df

    def _abbr(self, tid) -> str:
        return self._teams.set_index("id").loc[tid, "abbreviation"]

    def player_career(self, player_id: int, per_mode="PerGame") -> pd.DataFrame:
        rng = self._rng("career", player_id)
        rows = []
        base = rng.uniform(12, 28)
        for yr in range(2018, 2027):
            season = f"{yr}-{str(yr + 1)[-2:]}"
            gp = int(rng.integers(40, 80))
            rows.append({
                "PLAYER_ID": player_id, "SEASON_ID": season, "TEAM_ABBREVIATION": "GSW",
                "PLAYER_AGE": 22 + yr - 2018, "GP": gp, "GS": gp, "MIN": round(rng.uniform(28, 36), 1),
                "PTS": round(base + rng.normal(0, 3), 1), "REB": round(rng.uniform(3, 7), 1),
                "AST": round(rng.uniform(3, 8), 1), "STL": round(rng.uniform(0.6, 1.6), 1),
                "BLK": round(rng.uniform(0.1, 0.8), 1), "TOV": round(rng.uniform(1.5, 3.5), 1),
                "FG_PCT": round(rng.uniform(0.43, 0.51), 3), "FG3_PCT": round(rng.uniform(0.36, 0.45), 3),
                "FT_PCT": round(rng.uniform(0.85, 0.93), 3), "FG3M": round(rng.uniform(3, 5.5), 1),
            })
        return pd.DataFrame(rows)

    def player_game_log(self, player_id: int, season, season_type="Regular Season") -> pd.DataFrame:
        rng = self._rng("log", player_id, season)
        start = pd.Timestamp(f"{season[:4]}-10-22")
        rows = []
        for g in range(60):
            rows.append({
                "SEASON_ID": season, "Player_ID": player_id, "Game_ID": f"00{g:08d}",
                "GAME_DATE": (start + pd.Timedelta(days=int(g * 2.4))).strftime("%b %d, %Y"),
                "MATCHUP": f"GSW vs. {self._teams.iloc[g % 30]['abbreviation']}",
                "WL": "W" if rng.random() > 0.45 else "L", "MIN": int(rng.integers(26, 40)),
                "PTS": int(rng.integers(10, 45)), "REB": int(rng.integers(1, 11)),
                "AST": int(rng.integers(1, 12)), "FG3M": int(rng.integers(0, 10)),
                "FG_PCT": round(rng.uniform(0.3, 0.65), 3), "PLUS_MINUS": int(rng.integers(-20, 25)),
            })
        return pd.DataFrame(rows)

    def shot_chart(self, season, player_id: int = 0, team_id: int = 0,
                   season_type="Regular Season") -> pd.DataFrame:
        rng = self._rng("shots", player_id, team_id, season)
        n = 900
        kind = rng.choice(["rim", "mid", "three"], size=n, p=[0.32, 0.18, 0.5])
        ang = rng.uniform(0, np.pi, n)
        dist = np.where(kind == "rim", rng.uniform(0, 6, n),
                        np.where(kind == "mid", rng.uniform(8, 21, n), rng.uniform(23.8, 28, n)))
        x = np.clip(np.cos(ang) * dist * 10, -245, 245)
        y = np.sin(ang) * dist * 10
        corner = (kind == "three") & (rng.random(n) < 0.18)
        x = np.where(corner, rng.choice([-1, 1], n) * rng.uniform(222, 235, n), x)
        y = np.where(corner, rng.uniform(-40, 80, n), y)
        p_make = np.where(kind == "rim", 0.64, np.where(kind == "mid", 0.44, 0.39))
        made = (rng.random(n) < p_make).astype(int)
        zone = np.where(kind == "rim", "Restricted Area",
                        np.where(kind == "mid", "Mid-Range",
                                 np.where(corner, np.where(x < 0, "Left Corner 3", "Right Corner 3"), "Above the Break 3")))
        return pd.DataFrame({
            "PLAYER_ID": player_id, "TEAM_ID": team_id, "LOC_X": x.round(0).astype(int),
            "LOC_Y": y.round(0).astype(int), "SHOT_MADE_FLAG": made,
            "SHOT_DISTANCE": (np.hypot(x, y) / 10).round(0).astype(int), "SHOT_ZONE_BASIC": zone,
            "SHOT_TYPE": np.where(kind == "three", "3PT Field Goal", "2PT Field Goal"),
            "ACTION_TYPE": np.where(kind == "rim", "Driving Layup Shot", "Jump Shot"),
        })


@lru_cache(maxsize=1)
def provider():
    return MockProvider() if config.NBA_DATA_MODE == "mock" else LiveProvider()
