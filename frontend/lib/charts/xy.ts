import { teamMark, type ResolvedStyle, type Style } from "../theme";
import { asList, baseLayout, fmt, groupColors, isPct, label, LABELS, plot, type ChartPayload, type Row, type Trace } from "./shared";

export function xy(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle, kind: string) {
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
