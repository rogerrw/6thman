declare module "plotly.js-dist-min" {
  interface PlotlyStatic {
    newPlot(el: HTMLElement, data: unknown, layout: unknown, config?: unknown): Promise<void>;
    react(el: HTMLElement, data: unknown, layout: unknown, config?: unknown): Promise<void>;
    purge(el: HTMLElement): void;
    relayout(el: HTMLElement, update: unknown): Promise<void>;
    downloadImage(el: HTMLElement, opts: unknown): Promise<void>;
  }
  const Plotly: PlotlyStatic;
  export default Plotly;
}

declare module "*.json" {
  const value: unknown;
  export default value;
}
