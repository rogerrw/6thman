// Chart renderers. Each chart type lives in frontend/lib/charts/.
// This module is the public entry: dispatch, Plotly lifecycle, and table HTML.

import { resolveStyle, type Style } from "./theme";
import { bar } from "./charts/bar";
import { heatmap } from "./charts/heatmap";
import { histogram } from "./charts/histogram";
import { line } from "./charts/line";
import { scatter } from "./charts/scatter";
import { esc, loadPlotly, type ChartPayload } from "./charts/shared";
import { shotChart } from "./charts/shotChart";
import { tableHtml } from "./charts/table";

export type { ChartPayload };
export { tableHtml };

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
  if (kind === "bar") return bar(el, chart, style, resolved);
  if (kind === "line") return line(el, chart, style, resolved);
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
