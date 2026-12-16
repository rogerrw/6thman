import pytest

from backend.datasets import DatasetStore
from backend.nba_data import DataError, normalize_season
from backend.tools import ToolRunner


@pytest.fixture
def r():
    return ToolRunner(DatasetStore())


@pytest.mark.parametrize("raw,want", [("2026-27", "2026-27"), ("26-27", "2026-27"), ("2026-2027", "2026-27"),
                                      (2027, "2026-27"), ("2025/26", "2025-26")])
def test_normalize_season(raw, want):
    assert normalize_season(raw) == want


def test_plus_minus_vs_team_wins_scatter(r):
    s, _ = r.run("get_league_player_stats", {"season": "2026-27", "min_games": 20})
    assert {"PLUS_MINUS", "TEAM_W"} <= set(s["columns"])
    out, ui = r.run("create_chart", {"type": "scatter", "dataset": s["dataset"], "title": "t",
                                     "x": "PLUS_MINUS", "y": "TEAM_W", "label": "PLAYER_NAME", "trendline": True})
    assert ui["type"] == "chart" and -1 <= out["stats"]["pearson_r"] <= 1
    assert all("PLAYER_NAME" in d for d in ui["chart"]["data"][:5])


def test_season_comparison_melt_bar(r):
    c, _ = r.run("get_player_career_stats", {"players": ["Stephen Curry"], "seasons": ["2025-26", "26-27"]})
    assert c["rows"] == 2
    t, _ = r.run("transform_dataset", {"source": c["dataset"], "name": "cmp",
                                       "melt": {"id_columns": ["SEASON_ID"], "value_columns": ["PTS", "AST", "REB"]}})
    assert t["rows"] == 6
    _, ui = r.run("create_chart", {"type": "bar", "dataset": "cmp", "title": "x", "x": "STAT", "y": "VALUE",
                                   "group": "SEASON_ID"})
    assert len(ui["chart"]["data"]) == 6


def test_shot_chart_and_heatmap_and_table(r):
    s, _ = r.run("get_shot_chart_data", {"player": "Stephen Curry"})
    _, ui = r.run("create_chart", {"type": "shot_chart", "dataset": s["dataset"], "title": "s"})
    assert ui["chart"]["stats"]["zones"] and ui["chart"]["player_id"]
    t, _ = r.run("get_team_stats", {})
    _, ui = r.run("create_chart", {"type": "heatmap", "dataset": t["dataset"], "title": "h", "y": "TEAM_ABBREVIATION",
                                   "columns": ["PTS", "REB", "FG3_PCT"], "normalize": "column"})
    assert len(ui["chart"]["matrix"]["z"]) == 30
    _, ui = r.run("create_chart", {"type": "table", "dataset": t["dataset"], "title": "t",
                                   "columns": ["TEAM_NAME", "W", "L"]})
    assert ui["chart"]["columns"] == ["TEAM_NAME", "W", "L"]


def test_transform_filters_group_compute(r):
    s, _ = r.run("get_league_player_stats", {})
    t, _ = r.run("transform_dataset", {
        "source": s["dataset"], "name": "by_team",
        "filters": [{"column": "GP", "op": ">=", "value": 10}],
        "compute": [{"name": "PTS_PER_MIN", "left": "PTS", "op": "/", "right": "MIN"}],
        "group_by": {"by": "TEAM_ABBREVIATION", "agg": {"PTS_PER_MIN": "mean", "PLUS_MINUS": "sum"}},
        "sort_by": "PLUS_MINUS", "limit": 5})
    assert t["rows"] == 5


def test_errors_are_data_errors(r):
    with pytest.raises(DataError):
        r.run("create_chart", {"type": "scatter", "dataset": "nope", "title": "x", "x": "a", "y": "b"})
    s, _ = r.run("get_team_stats", {})
    with pytest.raises(DataError):
        r.run("create_chart", {"type": "scatter", "dataset": s["dataset"], "title": "x", "x": "W", "y": "NOT_A_COL"})
