"""Turns an agent-written chart spec into a render payload for the front end.

The payload holds the spec, the rows it needs and any precomputed stats (trend line,
shot zones, heatmap matrix). Colors, fonts and theme are NOT baked in: the front end
applies the current style, so users can restyle any chart without asking the agent.
"""
from __future__ import annotations

import uuid

import numpy as np
import pandas as pd

from .datasets import DatasetStore, _need, _records
from .nba_data import DataError

CHART_TYPES = ["scatter", "bar", "line", "table", "heatmap", "shot_chart", "histogram"]
MAX_ROWS = 3000
MAX_SHOTS = 6000


def _as_list(v) -> list:
    if v is None:
        return []
    return v if isinstance(v, list) else [v]


def build_chart(store: DatasetStore, spec: dict) -> dict:
    ctype = spec.get("type")
    if ctype not in CHART_TYPES:
        raise DataError(f"Chart type must be one of {CHART_TYPES}.")
    df = store.get(spec["dataset"])
    builder = {
        "scatter": _scatter, "bar": _xy, "line": _xy, "histogram": _histogram,
        "table": _table, "heatmap": _heatmap, "shot_chart": _shot_chart,
    }[ctype]
    payload = builder(df, spec)
    payload.update({"id": spec.get("id") or uuid.uuid4().hex[:10], "type": ctype, "spec": spec})
    return payload


def _base_cols(spec: dict) -> list[str]:
    cols = []
    for k in ("x", "group", "size", "label"):
        cols += _as_list(spec.get(k))
    cols += _as_list(spec.get("y"))
    cols += [c for c in ("PLAYER_ID", "TEAM_ID", "TEAM_ABBREVIATION") if c not in cols]
    return list(dict.fromkeys(cols))


def _scatter(df: pd.DataFrame, spec: dict) -> dict:
    x, y = spec.get("x"), spec.get("y")
    if not x or not y or isinstance(y, list):
        raise DataError("Scatter needs one 'x' and one 'y' column.")
    _need(df, x, y, *[c for c in _as_list(spec.get("group")) + _as_list(spec.get("size"))
                      + _as_list(spec.get("label"))])
    cols = [c for c in _base_cols(spec) if c in df.columns]
    d = df[cols].dropna(subset=[x, y]).head(MAX_ROWS)
    out = {"data": _records(d)}
    xs, ys = pd.to_numeric(d[x], errors="coerce"), pd.to_numeric(d[y], errors="coerce")
    ok = xs.notna() & ys.notna()
    if ok.sum() >= 3:
        slope, intercept = np.polyfit(xs[ok], ys[ok], 1)
        r = float(np.corrcoef(xs[ok], ys[ok])[0, 1])
        out["stats"] = {"n": int(ok.sum()), "pearson_r": round(r, 3), "r_squared": round(r * r, 3),
                        "slope": round(float(slope), 4), "intercept": round(float(intercept), 3),
                        "x_range": [float(xs[ok].min()), float(xs[ok].max())]}
    return out


def _xy(df: pd.DataFrame, spec: dict) -> dict:
    x, ys = spec.get("x"), _as_list(spec.get("y"))
    if not x or not ys:
        raise DataError("Bar/line charts need 'x' and at least one 'y'.")
    if spec.get("group") and len(ys) > 1:
        raise DataError("Use either several 'y' columns or a 'group' column, not both.")
    _need(df, x, *ys, *_as_list(spec.get("group")))
    cols = [c for c in _base_cols(spec) if c in df.columns]
    return {"data": _records(df[cols].head(MAX_ROWS))}


def _histogram(df: pd.DataFrame, spec: dict) -> dict:
    x = spec.get("x")
    _need(df, x, *_as_list(spec.get("group")))
    cols = [x] + _as_list(spec.get("group"))
    return {"data": _records(df[cols].dropna().head(MAX_ROWS * 3))}


def _table(df: pd.DataFrame, spec: dict) -> dict:
    cols = _as_list(spec.get("columns")) or [c for c in df.columns if not c.endswith("_RANK")][:12]
    _need(df, *cols)
    extra = [c for c in ("PLAYER_ID", "TEAM_ID") if c in df.columns and c not in cols]
    return {"data": _records(df[cols + extra].head(500)), "columns": cols}


def _heatmap(df: pd.DataFrame, spec: dict) -> dict:
    norm = spec.get("normalize", "none")
    if spec.get("z"):  # long format: x, y, z columns
        x, y, z = spec.get("x"), spec.get("y"), spec["z"]
        _need(df, x, y, z)
        piv = df.pivot_table(index=y, columns=x, values=z, aggfunc="mean", sort=False)
    else:  # wide format: one row per `y` label, numeric `columns`
        y, cols = spec.get("y"), _as_list(spec.get("columns"))
        if not y or not cols:
            raise DataError("Heatmap needs x/y/z (long data) or y + columns (wide data).")
        _need(df, y, *cols)
        piv = df.set_index(y)[cols].apply(pd.to_numeric, errors="coerce")
    raw = piv.copy()
    if norm == "column":  # z-score per column so stats on different scales compare
        piv = (piv - piv.mean()) / piv.std(ddof=0).replace(0, 1)
    elif norm == "row":
        piv = piv.sub(piv.mean(axis=1), axis=0).div(piv.std(axis=1, ddof=0).replace(0, 1), axis=0)
    clean = lambda m: [[None if pd.isna(v) else round(float(v), 3) for v in row] for row in m.values]
    return {
        "matrix": {"x": [str(c) for c in piv.columns], "y": [str(i) for i in piv.index],
                   "z": clean(piv), "raw": clean(raw), "normalized": norm != "none"},
        "data": [],
    }


ZONE_ORDER = ["Restricted Area", "In The Paint (Non-RA)", "Mid-Range", "Left Corner 3",
              "Right Corner 3", "Corner 3", "Above the Break 3", "Backcourt"]


def _shot_chart(df: pd.DataFrame, spec: dict) -> dict:
    _need(df, "LOC_X", "LOC_Y", "SHOT_MADE_FLAG")
    cols = [c for c in ["LOC_X", "LOC_Y", "SHOT_MADE_FLAG", "SHOT_ZONE_BASIC", "SHOT_DISTANCE",
                        "ACTION_TYPE", "GAME_DATE", "PLAYER_NAME"] if c in df.columns]
    d = df[cols]
    d = d[d["LOC_Y"] <= 420]  # drop heaves beyond half court
    zones = []
    if "SHOT_ZONE_BASIC" in d.columns:
        g = d.groupby("SHOT_ZONE_BASIC")["SHOT_MADE_FLAG"].agg(["sum", "count"]).reset_index()
        g["order"] = g["SHOT_ZONE_BASIC"].map(lambda z: ZONE_ORDER.index(z) if z in ZONE_ORDER else 99)
        for r in g.sort_values("order").itertuples():
            zones.append({"zone": r.SHOT_ZONE_BASIC, "fgm": int(r.sum), "fga": int(r.count),
                          "fg_pct": round(r.sum / r.count, 3) if r.count else None})
    pids = df["PLAYER_ID"].unique() if "PLAYER_ID" in df.columns else []
    return {
        "player_id": int(pids[0]) if len(pids) == 1 and pids[0] else None,
        "data": _records(d.head(MAX_SHOTS)),
        "stats": {"fga": int(len(d)), "fgm": int(d["SHOT_MADE_FLAG"].sum()),
                  "fg_pct": round(float(d["SHOT_MADE_FLAG"].mean()), 3) if len(d) else None,
                  "zones": zones},
    }
