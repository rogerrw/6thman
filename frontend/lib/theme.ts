// Themes, palettes, and team colors. shared/theme.json is also what the Python
// agent validates against, so a style the model asks for is a style the chart can draw.

import catalogJson from "@theme-catalog";

type Mode = "light" | "dark";

export type ThemeTokens = {
  label: string;
  dark: boolean;
  page: string;
  surface: string;
  text: string;
  muted: string;
  grid: string;
  axis: string;
  court: string;
  line: string;
};

type Palette = {
  label: string;
  light: string[];
  dark: string[];
  accent: Record<Mode, string>;
  sequential: Record<Mode, string[]>;
};

type Team = {
  id: number;
  name: string;
  city: string;
  full_name: string;
  nicknames: string[];
  colors: string[];
  accent: Record<Mode, string>;
  series: Record<Mode, string[]>;
  sequential: Record<Mode, string[]>;
};

type Catalog = {
  fonts: string[];
  themes: Record<string, ThemeTokens>;
  palettes: Record<string, Palette>;
  teams: Record<string, Team>;
  aliases: Record<string, string>;
  diverging: Record<string, Record<Mode, [number, string][]>>;
};

const catalog = catalogJson as unknown as Catalog;

export const FONTS = catalog.fonts;
export const THEMES = catalog.themes;
export const PALETTES = catalog.palettes;
export const TEAMS = catalog.teams;

export type Style = {
  theme: string;
  palette: string;
  accent: string;
  accentLocked: boolean;
  font: string;
  show_grid: boolean;
  show_labels: boolean;
  show_images: boolean;
  shot_mode: string | null;
  kind_override: Record<string, string>;
};

export type ResolvedStyle = {
  theme: ThemeTokens;
  themeId: string;
  palette: string;
  series: string[];
  accent: string;
  onAccent: string;
  sequential: string[];
  diverging: [number, string][];
};

const COLOR_SUFFIXES = [" colours", " colors", " colour", " color"];

function clean(raw: string): string {
  return raw.trim().toLowerCase().replace(/['’]/g, "").replace(/\s+/g, " ");
}

/** Palette id, team abbreviation, or null when the name is not in the catalog. */
export function lookupPalette(raw: string): string | null {
  const text = clean(raw);
  if (text in catalog.aliases) return catalog.aliases[text];
  for (const suffix of COLOR_SUFFIXES) {
    if (text.endsWith(suffix)) {
      const trimmed = text.slice(0, -suffix.length).trim();
      if (trimmed in catalog.aliases) return catalog.aliases[trimmed];
    }
  }
  return null;
}

function hexToRgb(h: string): [number, number, number] {
  let hex = h.replace("#", "");
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(h: string): number {
  const [r, g, b] = hexToRgb(h).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

export function mix(a: string, b: string, t: number): string {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const rgb = A.map((v, i) => Math.max(0, Math.min(255, Math.round(v + (B[i] - v) * t))));
  return "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
}

export function onAccent(hex: string): string {
  const white = contrast("#ffffff", hex);
  const black = contrast("#141414", hex);
  if (white >= 4.5 && white >= black) return "#ffffff";
  if (black >= 4.5) return "#141414";
  return white >= black ? "#ffffff" : "#141414";
}

function isHex(value: string): boolean {
  return /^#(?:[0-9a-fA-F]{6})$/.test(value);
}

function accentFor(paletteId: string, mode: Mode): string {
  if (paletteId === "teams" || !(paletteId in TEAMS) && !(paletteId in PALETTES)) {
    return PALETTES.default.accent[mode];
  }
  if (paletteId in TEAMS) return TEAMS[paletteId].accent[mode];
  return PALETTES[paletteId].accent[mode];
}

export function resolveStyle(style: Style): ResolvedStyle {
  const themeId = style.theme in THEMES ? style.theme : "light";
  const theme = THEMES[themeId];
  const mode: Mode = theme.dark ? "dark" : "light";
  const palette = lookupPalette(style.palette) ?? (style.palette in TEAMS || style.palette in PALETTES || style.palette === "teams" ? style.palette : "default");
  const divergingKey = palette === "colorblind" ? "colorblind" : "default";
  let series: string[];
  let sequential: string[];
  if (palette === "teams") {
    series = PALETTES.default[mode];
    sequential = PALETTES.default.sequential[mode];
  } else if (palette in TEAMS) {
    series = TEAMS[palette].series[mode];
    sequential = TEAMS[palette].sequential[mode];
  } else {
    const named = PALETTES[palette] ?? PALETTES.default;
    series = named[mode];
    sequential = named.sequential[mode];
  }
  const auto = accentFor(palette, mode);
  const accent = style.accentLocked && isHex(style.accent) ? style.accent.toLowerCase() : auto;
  return {
    theme,
    themeId,
    palette,
    series,
    accent,
    onAccent: onAccent(accent),
    sequential,
    diverging: catalog.diverging[divergingKey][mode],
  };
}

export function teamMark(abbr: string, dark: boolean): string | null {
  const team = TEAMS[(abbr || "").toUpperCase()];
  if (!team) return null;
  return team.accent[dark ? "dark" : "light"];
}

export const DEFAULT_STYLE: Style = {
  theme: "light",
  palette: "default",
  accent: PALETTES.default.accent.light,
  accentLocked: false,
  font: "Inter",
  show_grid: true,
  show_labels: true,
  show_images: true,
  shot_mode: null,
  kind_override: {},
};

export function cssVars(style: Style): Record<string, string> {
  const resolved = resolveStyle(style);
  return {
    "--page": resolved.theme.page,
    "--surface": resolved.theme.surface,
    "--text": resolved.theme.text,
    "--muted": resolved.theme.muted,
    "--grid": resolved.theme.grid,
    "--axis": resolved.theme.axis,
    "--accent": resolved.accent,
    "--on-accent": resolved.onAccent,
    "--chart-font": `"${style.font}", Inter, system-ui, sans-serif`,
    "--color-base-100": resolved.theme.surface,
    "--color-base-200": resolved.theme.page,
    "--color-base-300": resolved.theme.grid,
    "--color-base-content": resolved.theme.text,
    "--color-primary": resolved.accent,
    "--color-primary-content": resolved.onAccent,
    "--color-secondary": resolved.theme.axis,
    "--color-secondary-content": resolved.theme.text,
    "--color-accent": resolved.accent,
    "--color-accent-content": resolved.onAccent,
    "--color-neutral": resolved.theme.text,
    "--color-neutral-content": resolved.theme.surface,
  };
}

/** Apply an agent style event. Unknown ids are ignored; the accent follows the palette unless locked. */
export function applyStylePatch(style: Style, patch: Record<string, unknown>): Style {
  const next: Style = { ...style, kind_override: { ...style.kind_override } };
  if (typeof patch.theme === "string" && patch.theme in THEMES) next.theme = patch.theme;
  if (typeof patch.palette === "string") {
    const id = lookupPalette(patch.palette);
    if (id) {
      next.palette = id;
      if (patch.accent_locked !== true) next.accentLocked = false;
    }
  }
  if (typeof patch.font === "string") {
    const font = FONTS.find((name) => name.toLowerCase() === patch.font!.toString().toLowerCase());
    if (font) next.font = font;
  }
  for (const key of ["show_grid", "show_labels", "show_images"] as const) {
    if (typeof patch[key] === "boolean") next[key] = patch[key];
  }
  if (patch.accent_locked === true && typeof patch.accent === "string" && isHex(patch.accent)) {
    next.accent = patch.accent.toLowerCase();
    next.accentLocked = true;
  }
  if (!next.accentLocked) next.accent = resolveStyle(next).accent;
  return next;
}

export function loadStyle(): Style {
  if (typeof window === "undefined") return DEFAULT_STYLE;
  try {
    const saved = JSON.parse(localStorage.getItem("cv-style") || "{}") as Partial<Style>;
    const style: Style = {
      ...DEFAULT_STYLE,
      ...saved,
      kind_override: { ...DEFAULT_STYLE.kind_override, ...(saved.kind_override || {}) },
    };
    if (saved.accent && saved.accentLocked === undefined) {
      const auto = resolveStyle({ ...style, accentLocked: false }).accent;
      const previousDefault = saved.accent.toLowerCase() === "#f47230";
      style.accentLocked = !previousDefault && saved.accent.toLowerCase() !== auto.toLowerCase();
    }
    if (!style.accentLocked) style.accent = resolveStyle(style).accent;
    return style;
  } catch {
    return DEFAULT_STYLE;
  }
}

export function saveStyle(style: Style) {
  try {
    localStorage.setItem("cv-style", JSON.stringify(style));
  } catch {
    /* private mode */
  }
}

export const headshotUrl = (playerId: number | string) =>
  `https://cdn.nba.com/headshots/nba/latest/260x190/${playerId}.png`;
export const logoUrl = (teamId: number | string) =>
  `https://cdn.nba.com/logos/nba/${teamId}/global/L/logo.svg`;

export function teamOptions(): { abbr: string; name: string }[] {
  return Object.entries(TEAMS)
    .map(([abbr, team]) => ({ abbr, name: team.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
