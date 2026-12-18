import { headshotUrl, logoUrl, mix, resolveStyle, type Style } from "../theme";
import { asList, esc, fmt, label, type ChartPayload, type Row } from "./shared";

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
