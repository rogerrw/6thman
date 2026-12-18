import type { ResolvedStyle, Style } from "../theme";
import { baseLayout, fmt, label, plot, type ChartPayload, type Trace } from "./shared";

export function heatmap(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle) {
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
