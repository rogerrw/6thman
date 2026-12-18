// Chart renderers. Each takes a chart payload from the backend and the current style,
// and draws with Plotly (or HTML for tables). Nothing here calls the agent.

import { courtShapes, COURT_RANGE, expectedFg } from "./court";
import {
  headshotUrl,
  logoUrl,
  mix,
  resolveStyle,
  teamMark,
  type ResolvedStyle,
  type Style,
} from "./theme";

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

type Row = Record<string, unknown>;
type Trace = Record<string, unknown>;

const LABELS: Record<string, string> = {
  PTS: "Points", REB: "Rebounds", AST: "Assists", STL: "Steals", BLK: "Blocks", TOV: "Turnovers",
  MIN: "Minutes", GP: "Games", W: "Wins", L: "Losses", PLUS_MINUS: "Plus-minus", FG_PCT: "FG%",
  FG3_PCT: "3P%", FT_PCT: "FT%", FG3M: "3PM", FG3A: "3PA", FGM: "FGM", FGA: "FGA", OREB: "Off. reb",
  DREB: "Def. reb", TEAM_W: "Team wins", TEAM_L: "Team losses", TEAM_W_PCT: "Team win %",
  W_PCT: "Win %", PLAYER_NAME: "Player", TEAM_ABBREVIATION: "Team", TEAM_NAME: "Team",
  SEASON_ID: "Season", AGE: "Age", PLAYER_AGE: "Age", NET_RATING: "Net rating", OFF_RATING: "Off. rating",
  DEF_RATING: "Def. rating", TS_PCT: "TS%", USG_PCT: "Usage %", EFG_PCT: "eFG%", PIE: "PIE",
  GAME_NUM: "Game", GAME_DATE: "Date", MATCHUP: "Matchup", WL: "W/L", STAT: "Stat", VALUE: "Value",
};

const label = (c?: string | null) =>
  c ? LABELS[c] || c.replace(/_/g, " ").toLowerCase().replace(/^./, (s) => s.toUpperCase()) : "";

const isPct = (col: string | undefined, spec: Row) =>
  spec.value_format === "percent" || /(_PCT|PCT_)/.test(col || "");

function fmt(v: unknown, col?: string, spec: Row = {}): string {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v !== "number") return col === "STAT" ? LABELS[String(v)] || String(v) : String(v);
  if (isPct(col, spec) && Math.abs(v) <= 1.5) return (v * 100).toFixed(1) + "%";
  const s = Number.isInteger(v) ? v.toLocaleString() : v.toFixed(Math.abs(v) >= 100 ? 0 : 1);
  return spec.value_format === "signed" || col === "PLUS_MINUS" ? (v > 0 ? "+" : "") + s : s;
}

const asList = (v: unknown): unknown[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const unique = <T,>(arr: T[]) => [...new Set(arr)];
const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || c);

type PlotlyStatic = {
  newPlot(el: HTMLElement, data: unknown, layout: unknown, config?: unknown): Promise<void>;
  react(el: HTMLElement, data: unknown, layout: unknown, config?: unknown): Promise<void>;
  purge(el: HTMLElement): void;
  relayout(el: HTMLElement, update: unknown): Promise<void>;
  downloadImage(el: HTMLElement, opts: unknown): Promise<void>;
};

let plotlyPromise: Promise<PlotlyStatic> | null = null;
function loadPlotly(): Promise<PlotlyStatic> {
  plotlyPromise ??= import("plotly.js-dist-min").then((mod) => mod.default as PlotlyStatic);
  return plotlyPromise;
}

const plotConfig = { displaylogo: false, responsive: true, modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d", "toImage"] };

function baseLayout(resolved: ResolvedStyle, style: Style, spec: Row, extra: Record<string, unknown> = {}): Record<string, any> {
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

async function plot(el: HTMLDivElement, traces: Trace[], layout: Record<string, unknown>) {
  const Plotly = await loadPlotly();
  Object.assign(layout, { height: parseInt(el.style.height, 10) || 480, autosize: true });
  const key = el.dataset.viewKey;
  if (key === el.dataset.lastKey) await Plotly.react(el, traces, layout, plotConfig);
  else {
    el.dataset.lastKey = key;
    await Plotly.newPlot(el, traces, layout, plotConfig);
  }
}

function groupColors(values: unknown[], groupCol: string | undefined, style: Style, resolved: ResolvedStyle) {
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

function scatter(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle) {
  const spec = chart.spec;
  const data = chart.data;
  const stats = chart.stats;
  const x = spec.x as string;
  const y = spec.y as string;
  const lab = spec.label as string | undefined;
  const hi = new Set(asList(spec.highlight).map(String));
  const pal = resolved.series;
  const th = resolved.theme;
  const sizeOf = (() => {
    if (!spec.size) return () => 10;
    const vals = data.map((d) => +((d[spec.size as string] as number) || 0));
    const mx = Math.max(...vals, 1);
    return (d: Row) => 6 + 18 * Math.sqrt(Math.max(0, +((d[spec.size as string] as number) || 0)) / mx);
  })();
  const hover = (d: Row) => `<b>${lab ? d[lab] : ""}</b>${spec.group && spec.group !== lab ? " · " + d[spec.group as string] : ""}` +
    `<br>${label(x)}: ${fmt(d[x], x, spec)}<br>${label(y)}: ${fmt(d[y], y, spec)}` +
    (spec.size ? `<br>${label(spec.size as string)}: ${fmt(d[spec.size as string], spec.size as string, spec)}` : "") + "<extra></extra>";
  const mk = (rows: Row[], color: string, name: string, extra: Record<string, unknown> = {}): Trace => ({
    type: "scatter", mode: "markers", name, x: rows.map((d) => d[x]), y: rows.map((d) => d[y]),
    hovertemplate: rows.map(hover),
    marker: { color, size: rows.map(sizeOf), opacity: 0.82, line: { color: th.surface, width: 1.5 }, ...extra },
  });
  const traces: Trace[] = [];
  let legend = false;
  const normal = data.filter((d) => !(lab && hi.has(String(d[lab]))));
  if (spec.group) {
    const g = groupColors(normal.map((d) => d[spec.group as string]), spec.group as string, style, resolved);
    legend = g.legend;
    g.cats.forEach((c) => traces.push(mk(normal.filter((d) => g.key(d[spec.group as string]) === c), g.map[c], String(c))));
  } else {
    traces.push(mk(normal, pal[0], "Players"));
  }
  const his = data.filter((d) => lab && hi.has(String(d[lab])));
  if (his.length) traces.push(mk(his, resolved.accent, "Highlighted", { size: his.map((d) => sizeOf(d) + 5), opacity: 1, line: { color: th.surface, width: 2 } }));

  const layout = baseLayout(resolved, style, spec, { showlegend: legend, hovermode: "closest" });
  const annotations: Record<string, unknown>[] = [];
  const shapes: Record<string, unknown>[] = [];
  if (spec.trendline !== false && stats && stats.slope !== undefined) {
    const [x0, x1] = stats.x_range as [number, number];
    const slope = stats.slope as number;
    const intercept = stats.intercept as number;
    shapes.push({
      type: "line", x0, x1, y0: intercept + slope * x0, y1: intercept + slope * x1,
      line: { color: th.muted, width: 2, dash: "dash" }, layer: "below",
    });
    annotations.push({
      x: x1, y: intercept + slope * x1, text: `r = ${(stats.pearson_r as number).toFixed(2)}`,
      showarrow: false, xanchor: "right", yanchor: "bottom", font: { color: th.muted, size: 12 },
    });
  }
  if (style.show_labels && lab) {
    const by = (k: string, dir: number) => [...data].filter((d) => typeof d[k] === "number").sort((a, b) => dir * ((b[k] as number) - (a[k] as number)));
    const pick = new Map<unknown, Row>();
    his.forEach((d) => pick.set(d[lab], d));
    ([[y, 1, 1], [y, -1, 1], [x, 1, 2], [x, -1, 2]] as [string, number, number][]).forEach(([k, dir, n]) => by(k, dir).slice(0, n).forEach((d) => pick.set(d[lab], d)));
    [...pick.values()].slice(0, 10).forEach((d, i) => annotations.push({
      x: d[x], y: d[y], text: hi.has(String(d[lab])) ? `<b>${d[lab]}</b>` : d[lab], showarrow: true, arrowhead: 0,
      arrowcolor: th.axis, ax: 0, ay: i % 2 ? -32 : -18, font: { size: 11, color: th.text }, bgcolor: th.surface, borderpad: 1,
    }));
  }
  const images: Record<string, unknown>[] = [];
  if (style.show_images && data.length <= 40 && data[0] && data[0].TEAM_ID && !data[0].PLAYER_ID) {
    const xs = data.map((d) => Number(d[x]));
    const ys = data.map((d) => Number(d[y]));
    const sx = (Math.max(...xs) - Math.min(...xs) || 1) * 0.06;
    const sy = (Math.max(...ys) - Math.min(...ys) || 1) * 0.08;
    data.forEach((d) => images.push({
      source: logoUrl(d.TEAM_ID as number), xref: "x", yref: "y", x: d[x], y: d[y],
      sizex: sx, sizey: sy, xanchor: "center", yanchor: "middle", layer: "above",
    }));
    traces.forEach((t) => { (t.marker as { opacity: number }).opacity = 0.15; });
  }
  Object.assign(layout, { shapes, annotations, images });
  return plot(el, traces, layout);
}

function xy(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle, kind: string) {
  const spec = chart.spec;
  const data = chart.data;
  const ys = asList(spec.y) as string[];
  const x = spec.x as string;
  const horiz = kind === "bar" && spec.orientation === "h";
  const pal = resolved.series;
  const th = resolved.theme;
  const hi = new Set(asList(spec.highlight).map(String));
  type Series = { name: string; rows: Row[]; col: string; color: string };
  let series: Series[];
  if (ys.length > 1) series = ys.map((col, i) => ({ name: label(col), rows: data, col, color: pal[i] || th.muted }));
  else if (spec.group) {
    const g = groupColors(data.map((d) => d[spec.group as string]), spec.group as string, style, resolved);
    series = g.cats.map((c) => ({ name: String(c), rows: data.filter((d) => g.key(d[spec.group as string]) === c), col: ys[0], color: g.map[c] }));
  } else series = [{ name: label(ys[0]), rows: data, col: ys[0], color: pal[0] }];

  const nBars = series.reduce((s, r) => s + r.rows.length, 0);
  const traces = series.map((s) => {
    const cats = s.rows.map((d) => (x === "STAT" ? (LABELS[String(d[x])] || d[x]) : d[x]));
    const vals = s.rows.map((d) => d[s.col]);
    let color: string | string[] = s.color;
    if (series.length === 1 && kind === "bar") {
      color = s.rows.map((d) => {
        if (hi.has(String(d[x])) || hi.has(String(d.PLAYER_NAME))) return resolved.accent;
        if (style.palette === "teams" && d.TEAM_ABBREVIATION) return teamMark(String(d.TEAM_ABBREVIATION), th.dark) || s.color;
        return s.color;
      });
    }
    const t: Trace = {
      type: kind === "bar" ? "bar" : "scatter", name: s.name,
      x: horiz ? vals : cats, y: horiz ? cats : vals,
      hovertemplate: s.rows.map((d) => `<b>${d[x]}</b>${series.length > 1 ? " · " + s.name : ""}<br>${label(s.col)}: ${fmt(d[s.col], s.col, spec)}<extra></extra>`),
    };
    if (kind === "bar") {
      t.orientation = horiz ? "h" : "v";
      t.marker = { color, line: { color: th.surface, width: 1 } };
      if (style.show_labels && nBars <= 30) {
        t.text = vals.map((v) => fmt(v, s.col, spec));
        t.textposition = "outside";
        t.cliponaxis = false;
        t.textfont = { color: th.text, size: 11 };
      }
    } else {
      t.mode = data.length > 60 ? "lines" : "lines+markers";
      t.line = { color, width: 2, shape: "linear" };
      t.marker = { size: 7, color, line: { color: th.surface, width: 1.5 } };
    }
    return t;
  });
  const layout = baseLayout(resolved, style, spec, {
    showlegend: series.length > 1, barmode: spec.barmode || "group", bargap: 0.28, bargroupgap: 0.06,
    barcornerradius: 4, hovermode: kind === "line" ? "x unified" : "closest",
  });
  const valAxis = (horiz ? layout.xaxis : layout.yaxis) as { tickformat?: string; title: { text: string }; showgrid?: boolean };
  if (ys.length === 1 && isPct(ys[0], spec)) valAxis.tickformat = ".0%";
  if (ys.length > 1 || spec.group) valAxis.title.text = (spec.y_title as string) ?? (ys.length === 1 ? label(ys[0]) : "");
  const xaxis = layout.xaxis as { showgrid?: boolean; title: { text: string } };
  const yaxis = layout.yaxis as { autorange?: string; showgrid?: boolean; title: { text: string } };
  if (horiz) {
    yaxis.autorange = "reversed";
    yaxis.showgrid = false;
    (layout.margin as { l: number }).l = 140;
    xaxis.title.text = (spec.x_title as string) ?? label(ys[0]);
    yaxis.title.text = (spec.y_title as string) ?? "";
  } else if (kind === "bar") xaxis.showgrid = false;
  if (kind === "line" && style.show_labels && series.length > 1 && series.length <= 4) {
    layout.annotations = series.map((s, i) => {
      const t = traces[i];
      const n = (t.x as unknown[]).length - 1;
      return { x: (t.x as unknown[])[n], y: (t.y as unknown[])[n], text: s.name, showarrow: false, xanchor: "left", xshift: 6, font: { color: th.text, size: 11 } };
    });
    (layout.margin as { r: number }).r = 90;
  }
  return plot(el, traces, layout);
}

function histogram(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle) {
  const spec = chart.spec;
  const data = chart.data;
  const pal = resolved.series;
  const th = resolved.theme;
  const groups = spec.group ? unique(data.map((d) => d[spec.group as string])).slice(0, 4) : [null];
  const traces = groups.map((g, i) => ({
    type: "histogram", name: g ?? label(spec.x as string), opacity: groups.length > 1 ? 0.65 : 1,
    x: data.filter((d) => g === null || d[spec.group as string] === g).map((d) => d[spec.x as string]),
    nbinsx: spec.bins || 25, marker: { color: pal[i], line: { color: th.surface, width: 1.5 } },
  }));
  const layout = baseLayout(resolved, style, spec, { barmode: "overlay", showlegend: groups.length > 1, bargap: 0.04 });
  (layout.yaxis as { title: { text: string } }).title.text = (spec.y_title as string) ?? "Count";
  return plot(el, traces, layout);
}

function heatmap(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle) {
  const spec = chart.spec;
  const matrix = chart.matrix!;
  const th = resolved.theme;
  const xs = matrix.x.map((c) => label(c));
  const cells = matrix.x.length * matrix.y.length;
  const rawFmt = (v: unknown, j: number) => fmt(v, matrix.x[j], spec);
  const seq = resolved.sequential;
  const trace: Trace = {
    type: "heatmap", x: xs, y: matrix.y, z: matrix.z, xgap: 2, ygap: 2,
    colorscale: matrix.normalized ? resolved.diverging : seq.map((c, i) => [i / (seq.length - 1), c]),
    zmid: matrix.normalized ? 0 : undefined,
    customdata: matrix.raw.map((row) => row.map((v, j) => rawFmt(v, j))),
    hovertemplate: "<b>%{y}</b><br>%{x}: %{customdata}" + (matrix.normalized ? "<br>vs. average: %{z:+.2f} SD" : "") + "<extra></extra>",
    colorbar: {
      title: { text: matrix.normalized ? "SD from avg" : "", font: { color: th.muted, size: 11 } },
      tickfont: { color: th.muted }, outlinewidth: 0, thickness: 10,
    },
  };
  if (style.show_labels && cells <= 400) {
    trace.text = trace.customdata;
    trace.texttemplate = "%{text}";
    trace.textfont = { size: 10 };
  }
  const layout = baseLayout(resolved, style, spec);
  const yaxis = layout.yaxis as { autorange?: string; showgrid?: boolean; title: { text: string } };
  const xaxis = layout.xaxis as { side?: string; showgrid?: boolean; title: { text: string } };
  yaxis.autorange = "reversed";
  xaxis.side = "top";
  xaxis.showgrid = yaxis.showgrid = false;
  xaxis.title.text = "";
  yaxis.title.text = "";
  (layout.margin as { t: number }).t = 40;
  return plot(el, [trace], layout);
}

function shotChart(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle) {
  const spec = chart.spec;
  const data = chart.data as Row[];
  const th = resolved.theme;
  const mode = (style.shot_mode || spec.shot_mode || "dots") as string;
  const pal = resolved.series;
  const traces: Trace[] = [];
  const annotations: Record<string, unknown>[] = [];
  const shotHover = (d: Row) => `${d.SHOT_MADE_FLAG ? "Made" : "Missed"} · ${d.SHOT_DISTANCE ?? ""} ft` +
    (d.ACTION_TYPE ? `<br>${d.ACTION_TYPE}` : "") + (d.GAME_DATE ? `<br>${d.GAME_DATE}` : "") + "<extra></extra>";

  if (mode === "hex") {
    const s = 14;
    const bins = new Map<string, { q: number; r: number; n: number; m: number; exp: number }>();
    data.forEach((d) => {
      const q = (Math.sqrt(3) / 3 * (d.LOC_X as number) - (d.LOC_Y as number) / 3) / s;
      const r = (2 / 3 * (d.LOC_Y as number)) / s;
      let rx = Math.round(q), rz = Math.round(r), ry = Math.round(-q - r);
      const dx = Math.abs(rx - q), dz = Math.abs(rz - r), dy = Math.abs(ry + q + r);
      if (dx > dy && dx > dz) rx = -ry - rz;
      else if (dz > dy) rz = -rx - ry;
      const k = rx + "," + rz;
      const b = bins.get(k) || { q: rx, r: rz, n: 0, m: 0, exp: 0 };
      b.n++;
      b.m += d.SHOT_MADE_FLAG as number;
      b.exp += expectedFg(d as { LOC_X: number; LOC_Y: number; SHOT_DISTANCE?: number; SHOT_TYPE?: string });
      bins.set(k, b);
    });
    const arr = [...bins.values()].filter((b) => b.n >= 2);
    const maxN = Math.max(...arr.map((b) => b.n), 1);
    const pxPerUnit = (el.clientWidth || 600) / 520;
    traces.push({
      type: "scatter", mode: "markers",
      x: arr.map((b) => s * Math.sqrt(3) * (b.q + b.r / 2)),
      y: arr.map((b) => s * 1.5 * b.r),
      marker: {
        symbol: "hexagon",
        size: arr.map((b) => Math.max(4, 2 * s * pxPerUnit * Math.sqrt(b.n / maxN) * 0.98)),
        color: arr.map((b) => b.m / b.n - b.exp / b.n),
        cmin: -0.15, cmax: 0.15,
        colorscale: resolved.diverging,
        line: { width: 0 },
        colorbar: {
          title: { text: "FG% vs. league avg", font: { color: th.muted, size: 11 }, side: "top" },
          tickformat: "+.0%", tickfont: { color: th.muted, size: 10 }, outlinewidth: 0, thickness: 8, len: 0.42,
          orientation: "h", x: 0.5, xanchor: "center", y: 0.97, yanchor: "top", bgcolor: th.court,
        },
      },
      hovertemplate: arr.map((b) => `${b.m}/${b.n} (${(100 * b.m / b.n).toFixed(0)}%)<br>League avg here ≈ ${(100 * b.exp / b.n).toFixed(0)}%<extra></extra>`),
    });
  } else {
    const made = data.filter((d) => d.SHOT_MADE_FLAG);
    const miss = data.filter((d) => !d.SHOT_MADE_FLAG);
    const faint = mode === "zones";
    traces.push({
      type: "scatter", mode: "markers", name: "Missed",
      x: miss.map((d) => d.LOC_X), y: miss.map((d) => d.LOC_Y),
      marker: { symbol: "x-thin", size: 7, line: { width: 1.5, color: th.muted }, opacity: faint ? 0.15 : 0.55 },
      hovertemplate: miss.map(shotHover),
    });
    traces.push({
      type: "scatter", mode: "markers", name: "Made",
      x: made.map((d) => d.LOC_X), y: made.map((d) => d.LOC_Y),
      marker: { size: 7, color: pal[0], opacity: faint ? 0.2 : 0.8, line: { color: th.court, width: 1 } },
      hovertemplate: made.map(shotHover),
    });
    if (faint && data.length && data[0].SHOT_ZONE_BASIC) {
      const zones: Record<string, { x: number; y: number; n: number; m: number }> = {};
      data.forEach((d) => {
        const name = String(d.SHOT_ZONE_BASIC);
        const z = zones[name] || (zones[name] = { x: 0, y: 0, n: 0, m: 0 });
        z.x += d.LOC_X as number;
        z.y += d.LOC_Y as number;
        z.n++;
        z.m += d.SHOT_MADE_FLAG as number;
      });
      const SPOT: Record<string, [number, number]> = {
        "Restricted Area": [0, 18], "In The Paint (Non-RA)": [0, 105], "Mid-Range": [0, 185],
        "Left Corner 3": [-195, 30], "Right Corner 3": [195, 30], "Above the Break 3": [0, 300],
      };
      Object.entries(zones).filter(([n, z]) => z.n >= 5 && n !== "Backcourt").forEach(([name, z]) => annotations.push({
        x: (SPOT[name] || [Math.max(-200, Math.min(200, z.x / z.n))])[0],
        y: (SPOT[name] || [0, z.y / z.n])[1],
        showarrow: false, bgcolor: th.surface, bordercolor: th.axis, borderpad: 4,
        text: `<b>${(100 * z.m / z.n).toFixed(1)}%</b><br><span style="font-size:10px">${z.m}/${z.n} · ${name}</span>`,
        font: { color: th.text, size: 13 },
      }));
    }
  }
  const layout = baseLayout(resolved, style, spec, {
    shapes: courtShapes(th.line, th.court), annotations, showlegend: mode === "dots", hovermode: "closest",
    margin: { l: 8, r: 8, t: 8, b: 8 },
  });
  Object.assign(layout.xaxis as object, { range: COURT_RANGE.x, visible: false, fixedrange: false, showgrid: false });
  Object.assign(layout.yaxis as object, { range: COURT_RANGE.y, visible: false, scaleanchor: "x", scaleratio: 1, showgrid: false });
  layout.legend = { ...(layout.legend as Record<string, unknown>), y: 0.99, x: 0.01, orientation: "v", bgcolor: th.court };
  if (style.show_images && chart.player_id) {
    layout.images = [{ source: headshotUrl(chart.player_id), xref: "x", yref: "y", x: 245, y: 420, sizex: 110, sizey: 80, xanchor: "right", yanchor: "top" }];
  }
  return plot(el, traces, layout);
}

export function tableHtml(chart: ChartPayload, style: Style, cols: string[], sortState: { col: string; dir: number } | null): string {
  const spec = chart.spec;
  const resolved = resolveStyle(style);
  const th = resolved.theme;
  let rows = [...chart.data];
  if (sortState && sortState.col) rows.sort((a, b) => {
    const A = a[sortState.col], B = b[sortState.col];
    return (typeof A === "number" && typeof B === "number" ? A - B : String(A).localeCompare(String(B))) * sortState.dir;
  });
  const hi = new Set(asList(spec.highlight).map(String));
  const numeric = cols.filter((c) => rows.some((r) => typeof r[c] === "number") && !/_ID$/.test(c));
  const ext: Record<string, [number, number]> = {};
  numeric.forEach((c) => {
    const v = rows.map((r) => r[c]).filter((n): n is number => typeof n === "number");
    ext[c] = [Math.min(...v), Math.max(...v)];
  });
  const ink = resolved.sequential[Math.min(4, resolved.sequential.length - 1)];
  const shade = (c: string, v: unknown) => {
    if (typeof v !== "number" || !ext[c] || ext[c][1] === ext[c][0]) return "";
    const t = (v - ext[c][0]) / (ext[c][1] - ext[c][0]);
    return `background:${mix(th.surface, ink, t * (th.dark ? 0.7 : 0.8))}`;
  };
  const img = (r: Row) => {
    if (!style.show_images) return "";
    if (r.PLAYER_ID) return `<img class="hs" src="${headshotUrl(r.PLAYER_ID as number)}" alt="" loading="lazy" onerror="this.remove()">`;
    if (r.TEAM_ID) return `<img class="logo" src="${logoUrl(r.TEAM_ID as number)}" alt="" loading="lazy" onerror="this.remove()">`;
    return "";
  };
  const head = cols.map((c) => `<th data-col="${esc(c)}" class="${numeric.includes(c) ? "num" : ""}">${esc(label(c))}${sortState && sortState.col === c ? (sortState.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("");
  const body = rows.map((r) => `<tr class="${cols.some((c) => hi.has(String(r[c]))) ? "hi" : ""}">` + cols.map((c, i) =>
    `<td class="${numeric.includes(c) ? "num" : ""}" style="${numeric.includes(c) ? shade(c, r[c]) : ""}">${i === 0 ? img(r) : ""}${esc(fmt(r[c], c, spec))}</td>`).join("") + "</tr>").join("");
  return `<table class="table table-sm table-pin-rows data-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function heightFor(el: HTMLDivElement, chart: ChartPayload, style: Style) {
  const kind = chart.type === "bar" || chart.type === "line" ? (style.kind_override?.[chart.id] || chart.type) : chart.type;
  if (kind === "shot_chart") return Math.round(Math.min((el.parentElement?.clientWidth || 720) - 48, 720) * 477 / 504);
  if (kind === "heatmap") return Math.max(360, 26 * (chart.matrix?.y.length || 1) + 110);
  if (kind === "bar" && chart.spec.orientation === "h") {
    const n = new Set(chart.data.map((d) => d[chart.spec.x as string])).size;
    return Math.max(360, 30 * n + 110);
  }
  return 480;
}

function draw(el: HTMLDivElement, chart: ChartPayload, style: Style) {
  const resolved = resolveStyle(style);
  const kind = chart.type === "bar" || chart.type === "line" ? (style.kind_override?.[chart.id] || chart.type) : chart.type;
  if (kind === "scatter") return scatter(el, chart, style, resolved);
  if (kind === "bar" || kind === "line") return xy(el, chart, style, resolved, kind);
  if (kind === "histogram") return histogram(el, chart, style, resolved);
  if (kind === "heatmap") return heatmap(el, chart, style, resolved);
  if (kind === "shot_chart") return shotChart(el, chart, style, resolved);
}

export async function renderChart(el: HTMLDivElement, chart: ChartPayload, style: Style, current: () => boolean = () => true) {
  const h = heightFor(el, chart, style);
  el.dataset.viewKey = [chart.id, style.kind_override?.[chart.id] || "", chart.type === "shot_chart" ? (style.shot_mode || chart.spec.shot_mode || "dots") : "", style.theme].join("|");
  el.style.height = h + "px";
  await loadPlotly();
  if (!current()) return;
  await draw(el, chart, style);
}

export async function purgePlot(el: HTMLDivElement | null) {
  if (!el) return;
  const Plotly = await loadPlotly();
  Plotly.purge(el);
  delete el.dataset.lastKey;
}

type PlotEl = HTMLDivElement & { layout?: { margin?: { t?: number }; title?: unknown } };

export async function downloadPng(el: PlotEl, style: Style, title: string, subtitle: string, filename: string) {
  const Plotly = await loadPlotly();
  const th = resolveStyle(style).theme;
  const old = { margin: { ...(el.layout?.margin || {}) }, title: el.layout?.title };
  await Plotly.relayout(el, {
    title: {
      text: `<b>${esc(title)}</b>` + (subtitle ? `<br><span style="font-size:13px;color:${th.muted}">${esc(subtitle)}</span>` : ""),
      x: 0.02, xanchor: "left", font: { size: 20, color: th.text },
    },
    "margin.t": (old.margin.t || 16) + 70,
  });
  await Plotly.downloadImage(el, {
    format: "png", filename, width: el.clientWidth * 1.5 > 1000 ? el.clientWidth : 1000,
    height: el.clientHeight + 70, scale: 2,
  });
  await Plotly.relayout(el, { title: old.title || { text: "" }, "margin.t": old.margin.t });
}
