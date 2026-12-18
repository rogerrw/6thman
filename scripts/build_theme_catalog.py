"""Build shared/theme.json. Re-run when brand colors change; the JSON is what the app reads."""
from __future__ import annotations

import colorsys
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def hex_to_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def rgb_to_hex(rgb) -> str:
    return "#{:02x}{:02x}{:02x}".format(*[max(0, min(255, round(v))) for v in rgb])


def luminance(h: str) -> float:
    def f(v: float) -> float:
        v = v / 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4

    r, g, b = [f(v) for v in hex_to_rgb(h)]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a: str, b: str) -> float:
    hi, lo = sorted((luminance(a), luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def rgb_hsl(h: str):
    r, g, b = hex_to_rgb(h)
    hh, light, sat = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
    return hh * 360, sat, light


def hsl_hex(h: float, s: float, light: float) -> str:
    r, g, b = colorsys.hls_to_rgb((h % 360) / 360, max(0, min(1, light)), max(0, min(1, s)))
    return rgb_to_hex((r * 255, g * 255, b * 255))


def adjust(hex_color: str, bgs: list[str], target: float = 3.0) -> str:
    """Move lightness, keeping hue, until the color clears `target` on every background."""
    if all(contrast(hex_color, bg) >= target for bg in bgs):
        return hex_color.lower()
    hue, sat, light = rgb_hsl(hex_color)
    best = None
    for i in range(101):
        nl = i / 100
        cand = hsl_hex(hue, sat, nl)
        score = min(contrast(cand, bg) for bg in bgs)
        if score >= target:
            dist = abs(nl - light)
            if best is None or dist < best[0]:
                best = (dist, cand)
    return (best[1] if best else hex_color).lower()


LIGHT = ["#ffffff"]
DARK = ["#191919"]


def pick_mark(colors: list[str], mode: str) -> str:
    bgs = LIGHT if mode == "light" else DARK
    primary = colors[0]
    if all(contrast(primary, bg) >= 3 for bg in bgs):
        return primary.lower()
    hue, sat, light = rgb_hsl(primary)
    if mode == "dark":
        # A bright second brand color (Lakers gold, Heat yellow) beats a lightened navy.
        for color in colors[1:]:
            _, cs, cl = rgb_hsl(color)
            if cs >= 0.45 and 0.40 <= cl <= 0.75 and all(contrast(color, bg) >= 3 for bg in bgs):
                if light < 0.38:
                    return color.lower()
        if sat >= 0.12:
            return adjust(primary, bgs)
        passing = [c for c in colors if all(contrast(c, bg) >= 3 for bg in bgs)]
        if passing:
            return max(passing, key=luminance).lower()
        return adjust(colors[1], bgs)
    if sat >= 0.12:
        return adjust(primary, bgs)
    passing = [c for c in colors[1:] if all(contrast(c, bg) >= 3 for bg in bgs)]
    return (passing[0] if passing else adjust(primary, bgs)).lower()


def too_close(a: str, b: str) -> bool:
    if a.lower() == b.lower():
        return True
    if contrast(a, b) >= 1.3:
        return False
    ha, _, la = rgb_hsl(a)
    hb, _, lb = rgb_hsl(b)
    dh = min(abs(ha - hb), 360 - abs(ha - hb))
    return dh < 14 and abs(la - lb) < 0.14


def series_for(colors: list[str], mark: str, bgs: list[str]) -> list[str]:
    out = [mark.lower()]

    def add(cand: str) -> None:
        cand = adjust(cand, bgs)
        if any(too_close(cand, prev) for prev in out):
            return
        out.append(cand)

    for color in colors:
        add(color)
        if len(out) == 6:
            return out
    hue, sat, _ = rgb_hsl(mark)
    sat = 0 if sat < 0.08 else min(0.82, max(sat, 0.5))
    for light in (0.30, 0.44, 0.56, 0.68, 0.24, 0.50, 0.36):
        add(hsl_hex(hue, sat, light))
        if len(out) == 6:
            return out
    if len(colors) > 1:
        hue, sat, _ = rgb_hsl(colors[1])
        sat = 0 if sat < 0.08 else min(0.82, max(sat, 0.45))
        for light in (0.34, 0.48, 0.62, 0.28):
            add(hsl_hex(hue, sat, light))
            if len(out) == 6:
                break
    return out


def ramp(mark: str, mode: str) -> list[str]:
    hue, sat, _ = rgb_hsl(mark)
    sat = 0 if sat < 0.08 else min(0.78, max(sat, 0.5))
    lights = (
        [0.28, 0.38, 0.48, 0.58, 0.70, 0.82, 0.92]
        if mode == "dark"
        else [0.90, 0.76, 0.62, 0.50, 0.38, 0.28, 0.18]
    )
    return [hsl_hex(hue, sat, light) for light in lights]


TEAMS = {
    "ATL": {"id": 1610612737, "city": "Atlanta", "name": "Hawks", "nicknames": ["hawks"], "colors": ["#E03A3E", "#C1D32F", "#26282A"]},
    "BOS": {"id": 1610612738, "city": "Boston", "name": "Celtics", "nicknames": ["celtics"], "colors": ["#007A33", "#BA9653", "#963821"]},
    "CLE": {"id": 1610612739, "city": "Cleveland", "name": "Cavaliers", "nicknames": ["cavaliers", "cavs"], "colors": ["#860038", "#FDBB30", "#041E42"]},
    "NOP": {"id": 1610612740, "city": "New Orleans", "name": "Pelicans", "nicknames": ["pelicans", "pels"], "colors": ["#0C2340", "#C8102E", "#85714D"]},
    "CHI": {"id": 1610612741, "city": "Chicago", "name": "Bulls", "nicknames": ["bulls"], "colors": ["#CE1141", "#000000", "#A0A0A0"]},
    "DAL": {"id": 1610612742, "city": "Dallas", "name": "Mavericks", "nicknames": ["mavericks", "mavs"], "colors": ["#00538C", "#B8C4CA", "#002B5E"]},
    "DEN": {"id": 1610612743, "city": "Denver", "name": "Nuggets", "nicknames": ["nuggets"], "colors": ["#0E2240", "#FEC524", "#8B2131"]},
    "GSW": {"id": 1610612744, "city": "Golden State", "name": "Warriors", "nicknames": ["warriors", "dubs"], "colors": ["#1D428A", "#FFC72C", "#26282A"]},
    "HOU": {"id": 1610612745, "city": "Houston", "name": "Rockets", "nicknames": ["rockets"], "colors": ["#CE1141", "#000000", "#C4CED4"]},
    "LAC": {"id": 1610612746, "city": "LA", "name": "Clippers", "nicknames": ["clippers", "la clippers", "los angeles clippers"], "colors": ["#C8102E", "#1D428A", "#BEC0C2"]},
    "LAL": {"id": 1610612747, "city": "Los Angeles", "name": "Lakers", "nicknames": ["lakers", "los angeles lakers"], "colors": ["#552583", "#FDB927", "#000000"]},
    "MIA": {"id": 1610612748, "city": "Miami", "name": "Heat", "nicknames": ["heat"], "colors": ["#98002E", "#F9A01B", "#000000"]},
    "MIL": {"id": 1610612749, "city": "Milwaukee", "name": "Bucks", "nicknames": ["bucks"], "colors": ["#00471B", "#EEE1C6", "#0077C0"]},
    "MIN": {"id": 1610612750, "city": "Minnesota", "name": "Timberwolves", "nicknames": ["timberwolves", "wolves"], "colors": ["#0C2340", "#236192", "#78BE20"]},
    "BKN": {"id": 1610612751, "city": "Brooklyn", "name": "Nets", "nicknames": ["nets"], "colors": ["#111111", "#777D84", "#C4CED4"]},
    "NYK": {"id": 1610612752, "city": "New York", "name": "Knicks", "nicknames": ["knicks"], "colors": ["#006BB6", "#F58426", "#BEC0C2"]},
    "ORL": {"id": 1610612753, "city": "Orlando", "name": "Magic", "nicknames": ["magic"], "colors": ["#0077C0", "#C4CED4", "#000000"]},
    "IND": {"id": 1610612754, "city": "Indiana", "name": "Pacers", "nicknames": ["pacers"], "colors": ["#002D62", "#FDBB30", "#BEC0C2"]},
    "PHI": {"id": 1610612755, "city": "Philadelphia", "name": "76ers", "nicknames": ["76ers", "sixers"], "colors": ["#006BB6", "#ED174C", "#002B5C"]},
    "PHX": {"id": 1610612756, "city": "Phoenix", "name": "Suns", "nicknames": ["suns"], "colors": ["#1D1160", "#E56020", "#F9AD1B"]},
    "POR": {"id": 1610612757, "city": "Portland", "name": "Trail Blazers", "nicknames": ["trail blazers", "blazers"], "colors": ["#E03A3E", "#000000", "#A0A0A0"]},
    "SAC": {"id": 1610612758, "city": "Sacramento", "name": "Kings", "nicknames": ["kings"], "colors": ["#5A2D81", "#63727A", "#000000"]},
    "SAS": {"id": 1610612759, "city": "San Antonio", "name": "Spurs", "nicknames": ["spurs"], "colors": ["#000000", "#C4CED4", "#8A8D8F"]},
    "OKC": {"id": 1610612760, "city": "Oklahoma City", "name": "Thunder", "nicknames": ["thunder"], "colors": ["#007AC1", "#EF3B24", "#002D62"]},
    "TOR": {"id": 1610612761, "city": "Toronto", "name": "Raptors", "nicknames": ["raptors"], "colors": ["#CE1141", "#000000", "#A1A1A4"]},
    "UTA": {"id": 1610612762, "city": "Utah", "name": "Jazz", "nicknames": ["jazz"], "colors": ["#4E2A84", "#000000", "#F9A01B"]},
    "MEM": {"id": 1610612763, "city": "Memphis", "name": "Grizzlies", "nicknames": ["grizzlies"], "colors": ["#5D76A9", "#12173F", "#F5B112"]},
    "WAS": {"id": 1610612764, "city": "Washington", "name": "Wizards", "nicknames": ["wizards"], "colors": ["#002B5C", "#E31837", "#C4CED4"]},
    "DET": {"id": 1610612765, "city": "Detroit", "name": "Pistons", "nicknames": ["pistons"], "colors": ["#C8102E", "#1D42BA", "#BEC0C2"]},
    "CHA": {"id": 1610612766, "city": "Charlotte", "name": "Hornets", "nicknames": ["hornets"], "colors": ["#1D1160", "#00788C", "#A1A1A4"]},
}

# Identity colors. Anything not listed is chosen by pick_mark.
FORCE = {
    ("LAL", "light"): "#552583",
    ("LAL", "dark"): "#FDB927",
    ("GSW", "light"): "#1D428A",
    ("GSW", "dark"): "#FFC72C",
    ("SAS", "light"): "#000000",
    ("SAS", "dark"): "#C4CED4",
    ("BOS", "light"): "#007A33",
    ("BOS", "dark"): "#007A33",
    ("BKN", "light"): "#111111",
    ("BKN", "dark"): "#C4CED4",
    ("NOP", "dark"): "#C8102E",
    ("CHA", "dark"): "#00788C",
    ("MIN", "dark"): "#78BE20",
}


def main() -> None:
    teams_out = {}
    for abbr, raw in TEAMS.items():
        colors = [c.lower() for c in raw["colors"]]
        accent, series, sequential = {}, {}, {}
        for mode, bgs in (("light", LIGHT), ("dark", DARK)):
            mark = adjust(FORCE.get((abbr, mode), pick_mark(colors, mode)), bgs)
            accent[mode] = mark
            series[mode] = series_for(colors, mark, bgs)
            sequential[mode] = ramp(mark, mode)
        teams_out[abbr] = {
            "id": raw["id"],
            "name": raw["name"],
            "city": raw["city"],
            "full_name": f"{raw['city']} {raw['name']}",
            "nicknames": raw["nicknames"],
            "colors": colors,
            "accent": accent,
            "series": series,
            "sequential": sequential,
        }

    base_palettes = {
        "default": {
            "label": "Default",
            "light": ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
            "dark": ["#5aa2f0", "#ff8a4c", "#2ee0b8", "#ffc14d", "#ff8fbf", "#3dcc5c", "#b3a6f5", "#ff7a7a"],
        },
        "colorblind": {
            "label": "Colorblind safe",
            "light": ["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#0077B8", "#D55E00", "#A38B00", "#000000"],
            "dark": ["#56B4E9", "#E69F00", "#2ec9a0", "#e59bc4", "#8ecfff", "#ff7a33", "#ffe14a", "#e6e6e6"],
        },
        "cool": {
            "label": "Cool",
            "light": ["#1b64be", "#00856e", "#6a4ce2", "#2f74c8", "#0a8a1c", "#4a32b0", "#14508f", "#5b3fd4"],
            "dark": ["#6aabf5", "#3ee0c4", "#c4b6ff", "#8ec4ff", "#5ee08a", "#d4c8ff", "#9fd0ff", "#7af0d8"],
        },
        "warm": {
            "label": "Warm",
            "light": ["#d24b22", "#b8860b", "#c2185b", "#c45a18", "#8d4f00", "#c44b78", "#9a3412", "#a16207"],
            "dark": ["#ff8a62", "#ffc14d", "#ff6b9d", "#ff9a57", "#f0b56a", "#ffb3d0", "#ff7043", "#ffe0a3"],
        },
        "mono": {
            "label": "Monochrome",
            "light": ["#0e3d7e", "#2370cd", "#1757ac", "#1b64be", "#0a2f66", "#3d7cc4", "#12407a", "#2a5ea8"],
            "dark": ["#8ec4ff", "#d6e8fc", "#5aa2ef", "#b9d7f8", "#eaf3ff", "#4d97e8", "#c5ddfa", "#74b4f8"],
        },
    }

    def uniq(colors: list[str], bgs: list[str]) -> list[str]:
        out: list[str] = []
        for color in colors:
            if any(too_close(color, prev) for prev in out):
                continue
            out.append(color)
        hue, sat, _ = rgb_hsl(out[0])
        for stop in (0.32, 0.46, 0.58, 0.7, 0.26, 0.4):
            if len(out) >= 8:
                break
            cand = adjust(hsl_hex(hue, sat, stop), bgs)
            if any(too_close(cand, prev) for prev in out):
                continue
            out.append(cand)
        return out[:8]

    palettes = {}
    for key, raw in base_palettes.items():
        light = uniq([adjust(c, LIGHT) for c in raw["light"]], LIGHT)
        dark = uniq([adjust(c, DARK) for c in raw["dark"]], DARK)
        palettes[key] = {
            "label": raw["label"],
            "light": light,
            "dark": dark,
            "accent": {"light": light[1], "dark": dark[1]},
            "sequential": {"light": ramp(light[0], "light"), "dark": ramp(dark[0], "dark")},
        }

    aliases = {
        "teams": "teams",
        "team colors": "teams",
        "each team": "teams",
        "each teams colors": "teams",
        "per team": "teams",
    }
    for key in palettes:
        aliases[key] = key
    skip_city = {"los angeles", "la"}
    for abbr, team in teams_out.items():
        aliases[abbr.lower()] = abbr
        aliases[team["name"].lower()] = abbr
        aliases[team["full_name"].lower()] = abbr
        city = team["city"].lower()
        if city not in skip_city:
            aliases[city] = abbr
        for nick in team["nicknames"]:
            aliases[nick.lower()] = abbr

    catalog = {
        "fonts": ["Inter", "Roboto Condensed", "Oswald", "Georgia", "JetBrains Mono"],
        "themes": {
            "light": {"label": "Light", "dark": False, "page": "#f4f4f2", "surface": "#ffffff", "text": "#191919", "muted": "#666666", "grid": "#e6e6e6", "axis": "#bdbdbd", "court": "#fbfaf7", "line": "#9a9a9a"},
            "dark": {"label": "Dark", "dark": True, "page": "#0f0f10", "surface": "#191919", "text": "#efefef", "muted": "#9c9c9c", "grid": "#2c2c2c", "axis": "#4a4a4a", "court": "#1f1f1f", "line": "#5c5c5c"},
            "hardwood": {"label": "Hardwood", "dark": False, "page": "#eadcc0", "surface": "#f6ead2", "text": "#2b1d0e", "muted": "#6b5436", "grid": "#e2cfab", "axis": "#b89a6a", "court": "#e9c98f", "line": "#8a6a3b"},
            "broadcast": {"label": "Broadcast", "dark": True, "page": "#050b1d", "surface": "#0b1530", "text": "#f2f5ff", "muted": "#9aa6c7", "grid": "#1b2747", "axis": "#33446e", "court": "#0f1c3d", "line": "#3f5282"},
            "retro": {"label": "Retro", "dark": False, "page": "#ece4cf", "surface": "#f7f1e1", "text": "#2a2420", "muted": "#6e6253", "grid": "#e4d9bf", "axis": "#b8a888", "court": "#f1e6c8", "line": "#9b8a68"},
        },
        "palettes": palettes,
        "teams": teams_out,
        "aliases": aliases,
        "diverging": {
            "default": {
                "light": [[0, "#1757ac"], [0.25, "#6aabf1"], [0.5, "#efefef"], [0.75, "#f28b82"], [1, "#c62828"]],
                "dark": [[0, "#1757ac"], [0.25, "#6aabf1"], [0.5, "#383838"], [0.75, "#f28b82"], [1, "#c62828"]],
            },
            "colorblind": {
                "light": [[0, "#0072b2"], [0.25, "#56b4e9"], [0.5, "#efefef"], [0.75, "#e69f00"], [1, "#d55e00"]],
                "dark": [[0, "#56b4e9"], [0.25, "#0072b2"], [0.5, "#383838"], [0.75, "#e69f00"], [1, "#d55e00"]],
            },
        },
    }

    assert teams_out["LAL"]["accent"]["light"] == "#552583"
    assert teams_out["LAL"]["accent"]["dark"] == "#fdb927"
    assert teams_out["GSW"]["accent"]["dark"] == "#ffc72c"
    assert teams_out["SAS"]["accent"]["light"] == "#000000"
    assert teams_out["SAS"]["accent"]["dark"] == "#c4ced4"
    assert teams_out["BOS"]["accent"]["dark"] == "#007a33"
    for abbr, team in teams_out.items():
        for mode, bg in (("light", "#ffffff"), ("dark", "#191919")):
            mark = team["accent"][mode]
            got = contrast(mark, bg)
            if got < 3:
                raise SystemExit(f"{abbr} {mode} {mark} contrast {got:.2f}")
            if len(set(team["series"][mode])) < 3:
                raise SystemExit(f"{abbr} {mode} series collapsed: {team['series'][mode]}")

    path = ROOT / "shared" / "theme.json"
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(catalog, indent=2) + "\n")
    print(f"wrote {path}")
    for abbr in ("LAL", "GSW", "BOS", "SAS", "BKN", "MIL", "MIN", "NOP", "MIA", "CHI", "CHA", "PHX"):
        team = teams_out[abbr]
        print(f"{abbr:4} light {team['accent']['light']:8} {team['series']['light']}")
        print(f"     dark  {team['accent']['dark']:8} {team['series']['dark']}")


if __name__ == "__main__":
    main()
