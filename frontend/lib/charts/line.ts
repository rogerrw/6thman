import type { ResolvedStyle, Style } from "../theme";
import type { ChartPayload } from "./shared";
import { xy } from "./xy";

export function line(el: HTMLDivElement, chart: ChartPayload, style: Style, resolved: ResolvedStyle) {
  return xy(el, chart, style, resolved, "line");
}
