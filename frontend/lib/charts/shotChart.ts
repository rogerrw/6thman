import { courtShapes, COURT_RANGE, expectedFg } from "../court";
import { headshotUrl, type ResolvedStyle, type Style } from "../theme";
import { baseLayout, plot, type ChartPayload, type Row, type Trace } from "./shared";

export function shotChart(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle) {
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
