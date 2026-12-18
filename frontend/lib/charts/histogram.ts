import type { ResolvedStyle, Style } from "../theme";
import { baseLayout, label, plot, unique, type ChartPayload } from "./shared";

export function histogram(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle) {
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
