// Themes (surfaces + inks) and palettes. Charts read these at render time, so any
// chart can be restyled instantly without asking the agent again.

window.THEMES = {
  light:     { dark: false, page: "#f4f4f2", surface: "#ffffff", text: "#191919", muted: "#666666", grid: "#e6e6e6", axis: "#bdbdbd", court: "#fbfaf7", line: "#9a9a9a" },
  dark:      { dark: true,  page: "#0f0f10", surface: "#191919", text: "#efefef", muted: "#9c9c9c", grid: "#2c2c2c", axis: "#4a4a4a", court: "#1f1f1f", line: "#5c5c5c" },
  hardwood:  { dark: false, page: "#eadcc0", surface: "#f6ead2", text: "#2b1d0e", muted: "#6b5436", grid: "#e2cfab", axis: "#b89a6a", court: "#e9c98f", line: "#8a6a3b" },
  broadcast: { dark: true,  page: "#050b1d", surface: "#0b1530", text: "#f2f5ff", muted: "#9aa6c7", grid: "#1b2747", axis: "#33446e", court: "#0f1c3d", line: "#3f5282" },
  retro:     { dark: false, page: "#ece4cf", surface: "#f7f1e1", text: "#2a2420", muted: "#6e6253", grid: "#e4d9bf", axis: "#b8a888", court: "#f1e6c8", line: "#9b8a68" },
};

// Categorical palettes. "default" is the validated 8-slot order (light / dark steps);
// keep the order — it is what keeps neighbouring series distinguishable for colour-blind readers.
window.PALETTES = {
  default:    { label: "Default",          light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
                                           dark:  ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"] },
  colorblind: { label: "Colorblind safe",  light: ["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#56B4E9", "#D55E00", "#F0E442", "#000000"],
                                           dark:  ["#56B4E9", "#E69F00", "#009E73", "#CC79A7", "#0072B2", "#D55E00", "#F0E442", "#BBBBBB"] },
  cool:       { label: "Cool",             light: ["#1b64be", "#00a888", "#6a4ce2", "#519ced", "#0aac23", "#9887ef"] },
  warm:       { label: "Warm",             light: ["#e2562a", "#f2a600", "#c2185b", "#f47230", "#8d4f00", "#ee7fac"] },
  mono:       { label: "Monochrome",       light: ["#2370cd", "#84b9f3", "#0e3d7e", "#519ced", "#1757ac", "#b6d5f8"] },
  teams:      { label: "Each team's colors", light: null },
};

// Sequential (one hue, light -> dark) and diverging (blue <-> gray <-> red) scales.
window.SEQUENTIAL = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
window.divergingScale = (dark) => [
  [0, "#1757ac"], [0.25, "#6aabf1"], [0.5, dark ? "#383838" : "#efefef"], [0.75, "#f28b82"], [1, "#c62828"],
];

// --- colour helpers -------------------------------------------------------------------
function hexToRgb(h) { h = h.replace("#", ""); if (h.length === 3) h = h.split("").map(c => c + c).join("");
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
function rgbToHex(rgb) { return "#" + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join(""); }
function luminance(h) { const c = hexToRgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
window.contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
window.mix = (a, b, t) => { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex(A.map((v, i) => v + (B[i] - v) * t)); };
// Nudge a brand colour until it is visible on the surface (e.g. Nets black on a dark theme).
window.visibleOn = (hex, surface, min = 1.8) => {
  let c = hex, i = 0; const toward = luminance(surface) > 0.4 ? "#000000" : "#ffffff";
  while (contrast(c, surface) < min && i++ < 12) c = mix(c, toward, 0.15);
  return c;
};

// Resolve the palette for a style + theme. A team abbreviation gives that team's colours first.
window.resolvePalette = (style) => {
  const th = THEMES[style.theme] || THEMES.light;
  let base;
  const key = (style.palette || "default");
  if (TEAMS[key.toUpperCase()]) {
    const fallback = PALETTES.default[th.dark ? "dark" : "light"];
    base = [...TEAMS[key.toUpperCase()].colors, ...fallback];
  } else {
    const p = PALETTES[key] || PALETTES.default;
    base = (th.dark && p.dark) || p.light || PALETTES.default[th.dark ? "dark" : "light"];
  }
  const seen = new Set();
  return base.map(c => visibleOn(c, th.surface)).filter(c => !seen.has(c) && seen.add(c));
};

window.teamColor = (abbr, surface) => {
  const t = TEAMS[abbr]; if (!t) return null;
  const c = t.colors.find(c => contrast(c, surface) >= 1.8) || t.colors[0];
  return visibleOn(c, surface);
};
