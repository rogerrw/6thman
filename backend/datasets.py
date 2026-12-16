"""Per-session store of named DataFrames, plus a safe, declarative transform language.

The agent never sees full tables. Each data tool saves a DataFrame under a name and
returns a compact summary (columns, row count, a few sample rows). The agent then
reshapes data with `transform` and charts it by name.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from .nba_data import DataError

_OPS = {
    "==": lambda s, v: s == v, "!=": lambda s, v: s != v,
    ">": lambda s, v: s > v, ">=": lambda s, v: s >= v,
    "<": lambda s, v: s < v, "<=": lambda s, v: s <= v,
    "in": lambda s, v: s.isin(v if isinstance(v, list) else [v]),
    "not_in": lambda s, v: ~s.isin(v if isinstance(v, list) else [v]),
    "contains": lambda s, v: s.astype(str).str.contains(str(v), case=False, regex=False),
}
_ARITH = {"+": np.add, "-": np.subtract, "*": np.multiply, "/": np.divide}
_AGGS = {"mean", "sum", "count", "max", "min", "median", "first"}


@dataclass
class Dataset:
    name: str
    df: pd.DataFrame
    description: str = ""


@dataclass
class DatasetStore:
    datasets: dict[str, Dataset] = field(default_factory=dict)

    def put(self, name: str, df: pd.DataFrame, description: str = "") -> Dataset:
        name = re.sub(r"[^a-zA-Z0-9_]+", "_", name).strip("_").lower() or "data"
        ds = Dataset(name, df.reset_index(drop=True), description)
        self.datasets[name] = ds
        return ds

    def get(self, name: str) -> pd.DataFrame:
        if name not in self.datasets:
            raise DataError(f"Unknown dataset '{name}'. Available: {', '.join(self.datasets) or 'none'}.")
        return self.datasets[name].df

    def listing(self) -> list[dict]:
        return [{"name": d.name, "rows": len(d.df), "description": d.description} for d in self.datasets.values()]


def summarize(ds: Dataset, preview_rows: int = 5, max_cols: int = 40) -> dict:
    df = ds.df
    cols = [c for c in df.columns if not c.endswith("_RANK") and c not in ("CFID", "CFPARAMS")]
    preview_cols = cols[:14]
    out = {
        "dataset": ds.name,
        "description": ds.description,
        "rows": int(len(df)),
        "columns": {c: str(df[c].dtype) for c in cols[:max_cols]},
        "preview": _records(df[preview_cols].head(preview_rows)),
    }
    if len(cols) > max_cols:
        out["note"] = f"{len(cols) - max_cols} more columns omitted (rank columns hidden)."
    return out


def _records(df: pd.DataFrame) -> list[dict]:
    df = df.replace([np.inf, -np.inf], np.nan)
    df = df.astype(object).where(df.notna(), None)
    return df.to_dict(orient="records")


def _need(df: pd.DataFrame, *cols: str) -> None:
    missing = [c for c in cols if c not in df.columns]
    if missing:
        raise DataError(f"Column(s) {missing} not found. Columns: {list(df.columns)[:50]}")


def transform(store: DatasetStore, spec: dict) -> Dataset:
    """Apply steps in a fixed order: concat, join, filter, compute, group_by, melt,
    select columns, rename, sort, limit. Saves the result under spec['name']."""
    df = store.get(spec["source"]).copy()

    for other in spec.get("concat") or []:
        df = pd.concat([df, store.get(other)], ignore_index=True, sort=False)

    if j := spec.get("join"):
        right = store.get(j["dataset"])
        on = j["on"] if isinstance(j["on"], list) else [j["on"]]
        _need(df, *on)
        _need(right, *on)
        keep = on + [c for c in (j.get("columns") or right.columns) if c not in on]
        df = df.merge(right[keep], on=on, how=j.get("how", "left"), suffixes=("", "_R"))

    for f in spec.get("filters") or []:
        _need(df, f["column"])
        op = _OPS.get(f.get("op", "=="))
        if op is None:
            raise DataError(f"Unknown filter op {f.get('op')}. Use one of {list(_OPS)}.")
        df = df[op(df[f["column"]], f.get("value"))]

    for c in spec.get("compute") or []:
        _need(df, c["left"])
        left = pd.to_numeric(df[c["left"]], errors="coerce")
        r = c["right"]
        right = pd.to_numeric(df[r], errors="coerce") if isinstance(r, str) else float(r)
        if isinstance(r, str):
            _need(df, r)
        fn = _ARITH.get(c.get("op", "/"))
        if fn is None:
            raise DataError("compute op must be one of + - * /")
        with np.errstate(divide="ignore", invalid="ignore"):
            df[c["name"]] = np.round(fn(left, right), c.get("round", 3))

    if g := spec.get("group_by"):
        by = g["by"] if isinstance(g["by"], list) else [g["by"]]
        _need(df, *by)
        agg = g.get("agg") or {}
        bad = [a for a in agg.values() if a not in _AGGS]
        if bad:
            raise DataError(f"Unsupported aggregations {bad}. Use {sorted(_AGGS)}.")
        _need(df, *agg)
        df = df.groupby(by, as_index=False).agg(agg)
        df = df.round(3)

    if m := spec.get("melt"):
        ids = m.get("id_columns") or []
        vals = m["value_columns"]
        _need(df, *ids, *vals)
        df = df.melt(id_vars=ids, value_vars=vals, var_name=m.get("var_name", "STAT"),
                     value_name=m.get("value_name", "VALUE"))

    if cols := spec.get("columns"):
        _need(df, *cols)
        df = df[cols]
    if ren := spec.get("rename"):
        df = df.rename(columns=ren)
    if sb := spec.get("sort_by"):
        sb = sb if isinstance(sb, list) else [sb]
        _need(df, *sb)
        df = df.sort_values(sb, ascending=spec.get("ascending", False))
    if lim := spec.get("limit"):
        df = df.head(int(lim))

    if df.empty:
        raise DataError("Transform produced 0 rows; loosen the filters.")
    return store.put(spec.get("name") or f"{spec['source']}_t", df, spec.get("description", ""))
