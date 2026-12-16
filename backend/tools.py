"""Tool definitions (JSON schemas for Claude) and their Python implementations."""
from __future__ import annotations

import pandas as pd

from . import config
from .charts import CHART_TYPES, build_chart
from .datasets import DatasetStore, summarize, transform
from .nba_data import MEASURE_TYPES, PER_MODES, SEASON_TYPES, DataError, find_team, normalize_season, provider

SEASON = {"type": "string", "description": "Season like '2026-27'. Defaults to the current season."}
SEASON_TYPE = {"type": "string", "enum": sorted(SEASON_TYPES), "default": "Regular Season"}
PER_MODE = {"type": "string", "enum": sorted(PER_MODES), "default": "PerGame"}
MEASURE = {"type": "string", "enum": sorted(MEASURE_TYPES), "default": "Base",
           "description": "Base = box score (PTS, REB, AST, PLUS_MINUS...). Advanced = OFF_RATING, "
                          "DEF_RATING, NET_RATING, TS_PCT, USG_PCT, PIE..."}
STR_OR_LIST = {"anyOf": [{"type": "string"}, {"type": "array", "items": {"type": "string"}}]}

TOOLS: list[dict] = [
    {
        "name": "ask_user",
        "description": "Ask the user a clarifying question and wait for the answer. Use ONLY when the "
                       "request is underspecified in a way that changes the chart (which stats, which "
                       "players, per-game vs totals, chart type). Offer 2-6 concrete options. Ask at most "
                       "one question per call; you can bundle related choices into one question.",
        "input_schema": {
            "type": "object",
            "properties": {
                "question": {"type": "string"},
                "options": {"type": "array", "items": {"type": "string"}, "maxItems": 8},
                "allow_multiple": {"type": "boolean", "default": False},
            },
            "required": ["question"],
        },
    },
    {
        "name": "find_player",
        "description": "Resolve a player name to an NBA player id and canonical name.",
        "input_schema": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]},
    },
    {
        "name": "get_league_player_stats",
        "description": "Stats for every player in a season (one row per player). Includes TEAM_W, TEAM_L, "
                       "TEAM_W_PCT (the player's team record) when include_team_record is true. Saved as "
                       "a dataset; returns its summary.",
        "input_schema": {
            "type": "object",
            "properties": {
                "season": SEASON, "per_mode": PER_MODE, "measure_type": MEASURE, "season_type": SEASON_TYPE,
                "min_games": {"type": "integer", "description": "Drop players with fewer games (GP)."},
                "min_minutes": {"type": "number", "description": "Drop players below this MIN (per mode)."},
                "include_team_record": {"type": "boolean", "default": True},
                "dataset_name": {"type": "string"},
            },
        },
    },
    {
        "name": "get_team_stats",
        "description": "Stats for all 30 teams in a season (W, L, W_PCT, PTS, PLUS_MINUS, ...).",
        "input_schema": {
            "type": "object",
            "properties": {"season": SEASON, "per_mode": PER_MODE, "measure_type": MEASURE,
                           "season_type": SEASON_TYPE, "dataset_name": {"type": "string"}},
        },
    },
    {
        "name": "get_player_career_stats",
        "description": "Season-by-season regular-season stats for one or more players (one row per "
                       "player-season, SEASON_ID like '2025-26'). Optionally keep only some seasons.",
        "input_schema": {
            "type": "object",
            "properties": {
                "players": {"type": "array", "items": {"type": "string"}, "minItems": 1},
                "per_mode": {"type": "string", "enum": ["PerGame", "Totals", "Per36"], "default": "PerGame"},
                "seasons": {"type": "array", "items": {"type": "string"}},
                "dataset_name": {"type": "string"},
            },
            "required": ["players"],
        },
    },
    {
        "name": "get_player_game_log",
        "description": "Game-by-game stats for one player in one season (GAME_DATE, MATCHUP, WL, PTS...). "
                       "Adds GAME_NUM (1..n in date order).",
        "input_schema": {
            "type": "object",
            "properties": {"player": {"type": "string"}, "season": SEASON, "season_type": SEASON_TYPE,
                           "dataset_name": {"type": "string"}},
            "required": ["player"],
        },
    },
    {
        "name": "get_shot_chart_data",
        "description": "Every field-goal attempt with court location (LOC_X, LOC_Y in tenths of feet, "
                       "hoop at 0,0), SHOT_MADE_FLAG, SHOT_ZONE_BASIC, SHOT_DISTANCE. Give a player "
                       "and/or a team.",
        "input_schema": {
            "type": "object",
            "properties": {"player": {"type": "string"}, "team": {"type": "string"}, "season": SEASON,
                           "season_type": SEASON_TYPE, "dataset_name": {"type": "string"}},
        },
    },
    {
        "name": "transform_dataset",
        "description": "Derive a new dataset. Steps run in this order: concat, join, filters, compute, "
                       "group_by, melt, columns, rename, sort_by, limit. Use melt to turn stat columns "
                       "into rows (e.g. to compare two seasons stat-by-stat in a grouped bar).",
        "input_schema": {
            "type": "object",
            "properties": {
                "source": {"type": "string"},
                "name": {"type": "string", "description": "Name for the new dataset."},
                "concat": {"type": "array", "items": {"type": "string"}},
                "join": {"type": "object", "properties": {
                    "dataset": {"type": "string"}, "on": STR_OR_LIST,
                    "how": {"type": "string", "enum": ["left", "inner", "outer"]},
                    "columns": {"type": "array", "items": {"type": "string"}}},
                    "required": ["dataset", "on"]},
                "filters": {"type": "array", "items": {"type": "object", "properties": {
                    "column": {"type": "string"},
                    "op": {"type": "string", "enum": ["==", "!=", ">", ">=", "<", "<=", "in", "not_in", "contains"]},
                    "value": {}}, "required": ["column", "op", "value"]}},
                "compute": {"type": "array", "items": {"type": "object", "properties": {
                    "name": {"type": "string"}, "left": {"type": "string"},
                    "op": {"type": "string", "enum": ["+", "-", "*", "/"]},
                    "right": {"anyOf": [{"type": "string"}, {"type": "number"}]},
                    "round": {"type": "integer"}}, "required": ["name", "left", "op", "right"]}},
                "group_by": {"type": "object", "properties": {
                    "by": STR_OR_LIST,
                    "agg": {"type": "object", "additionalProperties": {
                        "type": "string", "enum": ["mean", "sum", "count", "max", "min", "median", "first"]}}},
                    "required": ["by", "agg"]},
                "melt": {"type": "object", "properties": {
                    "id_columns": {"type": "array", "items": {"type": "string"}},
                    "value_columns": {"type": "array", "items": {"type": "string"}},
                    "var_name": {"type": "string"}, "value_name": {"type": "string"}},
                    "required": ["value_columns"]},
                "columns": {"type": "array", "items": {"type": "string"}},
                "rename": {"type": "object", "additionalProperties": {"type": "string"}},
                "sort_by": STR_OR_LIST,
                "ascending": {"type": "boolean"},
                "limit": {"type": "integer"},
            },
            "required": ["source", "name"],
        },
    },
    {
        "name": "create_chart",
        "description": (
            "Render a chart from a dataset. Field use by type:\n"
            "- scatter: x, y (numeric), optional group (color), size, label (hover/text), trendline.\n"
            "- bar / line: x (category), y (one column, or several for side-by-side series), or one y + "
            "group for long data. orientation 'h' for long name lists. barmode group|stack.\n"
            "- histogram: x, optional group, bins.\n"
            "- table: columns (ordered). Player/team rows get headshots/logos automatically.\n"
            "- heatmap: long data x,y,z  OR  wide data y (row label) + columns. normalize 'column' to "
            "compare stats on different scales.\n"
            "- shot_chart: dataset from get_shot_chart_data; shot_mode dots|hex|zones.\n"
            "highlight lists label values to emphasize (e.g. a player's name)."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "type": {"type": "string", "enum": CHART_TYPES},
                "dataset": {"type": "string"},
                "title": {"type": "string"}, "subtitle": {"type": "string"},
                "x": {"type": "string"}, "y": STR_OR_LIST, "z": {"type": "string"},
                "group": {"type": "string"}, "size": {"type": "string"}, "label": {"type": "string"},
                "columns": {"type": "array", "items": {"type": "string"}},
                "x_title": {"type": "string"}, "y_title": {"type": "string"},
                "orientation": {"type": "string", "enum": ["v", "h"]},
                "barmode": {"type": "string", "enum": ["group", "stack"]},
                "trendline": {"type": "boolean"},
                "normalize": {"type": "string", "enum": ["none", "column", "row"]},
                "bins": {"type": "integer"},
                "shot_mode": {"type": "string", "enum": ["dots", "hex", "zones"]},
                "highlight": {"type": "array", "items": {"type": "string"}},
                "value_format": {"type": "string", "enum": ["number", "percent", "signed"],
                                 "description": "percent for *_PCT columns stored as 0-1."},
            },
            "required": ["type", "dataset", "title"],
        },
    },
    {
        "name": "set_style",
        "description": "Change how charts look when the user asks (colors, theme, font). Applies to the "
                       "current chart and later ones. palette may be a named palette or a team "
                       "abbreviation like 'GSW' to use that team's colors.",
        "input_schema": {
            "type": "object",
            "properties": {
                "theme": {"type": "string", "enum": ["light", "dark", "hardwood", "broadcast", "retro"]},
                "palette": {"type": "string",
                            "description": "default | vivid | cool | warm | mono | colorblind | <TEAM ABBR>"},
                "accent": {"type": "string", "description": "Hex color for highlights, e.g. #FFC72C"},
                "font": {"type": "string", "enum": ["Inter", "Roboto Condensed", "Oswald", "Georgia", "JetBrains Mono"]},
                "show_grid": {"type": "boolean"}, "show_labels": {"type": "boolean"},
                "show_images": {"type": "boolean", "description": "Player headshots / team logos."},
            },
        },
    },
]


class ToolRunner:
    """Executes tools against a session's DatasetStore. Returns (result_for_model, ui_event|None)."""

    def __init__(self, store: DatasetStore):
        self.store = store
        self.p = provider()

    def run(self, name: str, args: dict) -> tuple[dict, dict | None]:
        fn = getattr(self, f"t_{name}", None)
        if fn is None:
            raise DataError(f"Unknown tool {name}")
        return fn(**args)

    # -- data tools ---------------------------------------------------------------------
    def t_find_player(self, name):
        return self.p.find_player(name), None

    def t_get_league_player_stats(self, season=None, per_mode="PerGame", measure_type="Base",
                                  season_type="Regular Season", min_games=None, min_minutes=None,
                                  include_team_record=True, dataset_name=None):
        season = normalize_season(season)
        df = self.p.league_player_stats(season, per_mode, measure_type, season_type)
        if df.empty:
            raise DataError(f"No player stats for {season} {season_type} yet.")
        if include_team_record:
            t = self.p.team_stats(season, "PerGame", "Base", season_type)[["TEAM_ID", "TEAM_NAME", "W", "L", "W_PCT"]]
            t = t.rename(columns={"W": "TEAM_W", "L": "TEAM_L", "W_PCT": "TEAM_W_PCT"})
            df = df.merge(t, on="TEAM_ID", how="left")
        if min_games:
            df = df[df["GP"] >= min_games]
        if min_minutes and "MIN" in df.columns:
            df = df[df["MIN"] >= min_minutes]
        desc = f"{season} {season_type} player stats ({per_mode}, {measure_type})"
        ds = self.store.put(dataset_name or f"players_{season}_{measure_type}", df, desc)
        return summarize(ds), None

    def t_get_team_stats(self, season=None, per_mode="PerGame", measure_type="Base",
                         season_type="Regular Season", dataset_name=None):
        season = normalize_season(season)
        df = self.p.team_stats(season, per_mode, measure_type, season_type)
        if "TEAM_ID" in df.columns:  # add abbreviations for labels/logos
            from .nba_data import all_teams
            ab = all_teams().set_index("id")["abbreviation"]
            df["TEAM_ABBREVIATION"] = df["TEAM_ID"].map(ab)
        ds = self.store.put(dataset_name or f"teams_{season}_{measure_type}", df,
                            f"{season} {season_type} team stats ({per_mode}, {measure_type})")
        return summarize(ds), None

    def t_get_player_career_stats(self, players, per_mode="PerGame", seasons=None, dataset_name=None):
        frames = []
        for name in players:
            pl = self.p.find_player(name)
            df = self.p.player_career(pl["id"], per_mode).copy()
            df.insert(1, "PLAYER_NAME", pl["full_name"])
            # traded seasons have per-team rows plus a 'TOT' row; keep the TOT row only
            if "TEAM_ABBREVIATION" in df.columns and (df["TEAM_ABBREVIATION"] == "TOT").any():
                dup = df["SEASON_ID"].duplicated(keep=False)
                df = df[~dup | (df["TEAM_ABBREVIATION"] == "TOT")]
            frames.append(df)
        df = pd.concat(frames, ignore_index=True)
        if seasons:
            want = [normalize_season(s) for s in seasons]
            missing = [s for s in want if s not in set(df["SEASON_ID"])]
            df = df[df["SEASON_ID"].isin(want)]
            if df.empty:
                raise DataError(f"No data for seasons {want}. The season may not have started "
                                f"or the player didn't play.")
        else:
            missing = []
        ds = self.store.put(dataset_name or "career_" + "_".join(p.split()[-1] for p in players), df,
                            f"Career {per_mode} stats: {', '.join(players)}")
        out = summarize(ds, preview_rows=8)
        if missing:
            out["warning"] = f"No rows for seasons {missing}."
        return out, None

    def t_get_player_game_log(self, player, season=None, season_type="Regular Season", dataset_name=None):
        season = normalize_season(season)
        pl = self.p.find_player(player)
        df = self.p.player_game_log(pl["id"], season, season_type).copy()
        if df.empty:
            raise DataError(f"No games for {pl['full_name']} in {season} {season_type}.")
        df["_d"] = pd.to_datetime(df["GAME_DATE"], format="mixed")
        df = df.sort_values("_d").drop(columns="_d").reset_index(drop=True)
        df.insert(0, "GAME_NUM", range(1, len(df) + 1))
        df.insert(1, "PLAYER_NAME", pl["full_name"])
        ds = self.store.put(dataset_name or f"gamelog_{pl['full_name'].split()[-1]}_{season}", df,
                            f"{pl['full_name']} {season} {season_type} game log")
        return summarize(ds), None

    def t_get_shot_chart_data(self, player=None, team=None, season=None, season_type="Regular Season",
                              dataset_name=None):
        if not player and not team:
            raise DataError("Give a player or a team.")
        season = normalize_season(season)
        pid = self.p.find_player(player)["id"] if player else 0
        tid = find_team(team)["id"] if team else 0
        df = self.p.shot_chart(season, player_id=pid, team_id=tid, season_type=season_type)
        if df.empty:
            raise DataError("No shots found for that player/team/season.")
        who = player or team
        ds = self.store.put(dataset_name or f"shots_{who.split()[-1]}_{season}", df,
                            f"{who} {season} {season_type} shot attempts")
        s = summarize(ds, preview_rows=3)
        s["fg_pct"] = round(float(df["SHOT_MADE_FLAG"].mean()), 3)
        return s, None

    def t_transform_dataset(self, **spec):
        ds = transform(self.store, spec)
        return summarize(ds, preview_rows=8), None

    # -- UI tools -----------------------------------------------------------------------
    def t_create_chart(self, **spec):
        payload = build_chart(self.store, spec)
        result = {"chart_id": payload["id"], "rendered": True, "rows": len(payload.get("data", []))}
        if "stats" in payload:
            st = dict(payload["stats"])
            if "zones" in st:
                st["zones"] = st["zones"][:8]
            result["stats"] = st
        return result, {"type": "chart", "chart": payload}

    def t_set_style(self, **style):
        return {"applied": style}, {"type": "style", "style": style}


def current_season() -> str:
    return config.CURRENT_SEASON
