import { logoUrl, type ResolvedStyle, type Style } from "../theme";
import { asList, baseLayout, fmt, groupColors, label, plot, type ChartPayload, type Row, type Trace } from "./shared";

export function scatter(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle) {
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
