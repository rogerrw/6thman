// Shared chart types, labels, Plotly loading, and layout helpers.

import { teamMark, type ResolvedStyle, type Style } from "../theme";

export type ChartPayload = {
  id: string;
  type: string;
  spec: Record<string, unknown>;
  data: Record<string, unknown>[];
  stats?: Record<string, unknown>;
  matrix?: {
    x: string[];
    y: string[];
    z: number[][];
    raw: unknown[][];
    normalized?: boolean;
  };
  columns?: string[];
  player_id?: number | null;
};

export type Row = Record<string, unknown>;
export type Trace = Record<string, unknown>;

export const LABELS: Record<string, string> = {
  PTS: "Points", REB: "Rebounds", AST: "Assists", STL: "Steals", BLK: "Blocks", TOV: "Turnovers",
  MIN: "Minutes", GP: "Games", W: "Wins", L: "Losses", PLUS_MINUS: "Plus-minus", FG_PCT: "FG%",
  FG3_PCT: "3P%", FT_PCT: "FT%", FG3M: "3PM", FG3A: "3PA", FGM: "FGM", FGA: "FGA", OREB: "Off. reb",
  DREB: "Def. reb", TEAM_W: "Team wins", TEAM_L: "Team losses", TEAM_W_PCT: "Team win %",
  W_PCT: "Win %", PLAYER_NAME: "Player", TEAM_ABBREVIATION: "Team", TEAM_NAME: "Team",
  SEASON_ID: "Season", AGE: "Age", PLAYER_AGE: "Age", NET_RATING: "Net rating", OFF_RATING: "Off. rating",
  DEF_RATING: "Def. rating", TS_PCT: "TS%", USG_PCT: "Usage %", EFG_PCT: "eFG%", PIE: "PIE",
  GAME_NUM: "Game", GAME_DATE: "Date", MATCHUP: "Matchup", WL: "W/L", STAT: "Stat", VALUE: "Value",
};

export const label = (c?: string | null) =>
  c ? LABELS[c] || c.replace(/_/g, " ").toLowerCase().replace(/^./, (s) => s.toUpperCase()) : "";

export const isPct = (col: string | undefined, spec: Row) =>
  spec.value_format === "percent" || /(_PCT|PCT_)/.test(col || "");

export function fmt(v: unknown, col?: string, spec: Row = {}): string {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v !== "number") return col === "STAT" ? LABELS[String(v)] || String(v) : String(v);
  if (isPct(col, spec) && Math.abs(v) <= 1.5) return (v * 100).toFixed(1) + "%";
  const s = Number.isInteger(v) ? v.toLocaleString() : v.toFixed(Math.abs(v) >= 100 ? 0 : 1);
  return spec.value_format === "signed" || col === "PLUS_MINUS" ? (v > 0 ? "+" : "") + s : s;
}

export const asList = (v: unknown): unknown[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
export const unique = <T,>(arr: T[]) => [...new Set(arr)];
export const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || c);

type PlotlyStatic = {
  newPlot(el: HTMLElement, data: unknown, layout: unknown, config?: unknown): Promise<void>;
  react(el: HTMLElement, data: unknown, layout: unknown, config?: unknown): Promise<void>;
  purge(el: HTMLElement): void;
  relayout(el: HTMLElement, update: unknown): Promise<void>;
  downloadImage(el: HTMLElement, opts: unknown): Promise<void>;
};

let plotlyPromise: Promise<PlotlyStatic> | null = null;
export function loadPlotly(): Promise<PlotlyStatic> {
  plotlyPromise ??= import("plotly.js-dist-min").then((mod) => mod.default as PlotlyStatic);
  return plotlyPromise;
}

const plotConfig = { displaylogo: false, responsive: true, modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d", "toImage"] };

export function baseLayout(resolved: ResolvedStyle, style: Style, spec: Row, extra: Record<string, unknown> = {}): Record<string, any> {
  const th = resolved.theme;
  const font = { family: `${style.font}, Inter, system-ui, sans-serif`, color: th.text, size: 13 };
  const axis = (title: string) => ({
    title: { text: title, font: { color: th.muted, size: 12 }, standoff: 10 },
    gridcolor: th.grid, showgrid: style.show_grid, zeroline: false, linecolor: th.axis,
    tickfont: { color: th.muted, size: 11 }, ticks: "", automargin: true,
  });
  return Object.assign({
    paper_bgcolor: th.surface, plot_bgcolor: th.surface, font,
    margin: { l: 56, r: 24, t: 16, b: 52 },
    xaxis: axis((spec.x_title as string) ?? label(spec.x as string)),
    yaxis: axis((spec.y_title as string) ?? (Array.isArray(spec.y) ? "" : label(spec.y as string))),
    hoverlabel: { bgcolor: th.surface, bordercolor: th.axis, font: { color: th.text, family: font.family } },
    legend: { orientation: "h", y: 1.08, x: 0, font: { color: th.text, size: 12 }, bgcolor: "rgba(0,0,0,0)" },
    showlegend: false,
  }, extra);
}

export async function plot(el: HTMLDivElement, traces: Trace[], layout: Record<string, unknown>) {
  const Plotly = await loadPlotly();
  Object.assign(layout, { height: parseInt(el.style.height, 10) || 480, autosize: true });
  const key = el.dataset.viewKey;
  if (key === el.dataset.lastKey) await Plotly.react(el, traces, layout, plotConfig);
  else {
    el.dataset.lastKey = key;
    await Plotly.newPlot(el, traces, layout, plotConfig);
  }
}

export function groupColors(values: unknown[], groupCol: string | undefined, style: Style, resolved: ResolvedStyle) {
  const pal = resolved.series;
  const th = resolved.theme;
  const teamish = /TEAM_ABBREVIATION/.test(groupCol || "");
  const all = unique(values.map((v) => String(v)));
  const map: Record<string, string> = {};
  if (teamish && style.palette === "teams") {
    all.forEach((c) => { map[c] = teamMark(c, th.dark) || th.muted; });
    return { map, cats: all, key: (v: unknown) => String(v), legend: all.length <= 8 };
  }
  const keep = all.length <= pal.length ? all : all.slice(0, Math.max(pal.length - 1, 1));
  keep.forEach((c, i) => { map[c] = pal[i]; });
  const key = (v: unknown) => (keep.includes(String(v)) ? String(v) : "Other");
  const cats = keep.length < all.length ? [...keep, "Other"] : keep;
  map.Other = th.muted;
  return { map, cats, key, legend: true };
}
