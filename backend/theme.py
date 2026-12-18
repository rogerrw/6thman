"""Theme catalog shared with the Next.js UI.

shared/theme.json is the source of truth. set_style is built from it, and every
style the agent sends is normalized to ids and colors that catalog actually contains.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

CATALOG_PATH = Path(__file__).resolve().parent.parent / "shared" / "theme.json"
CATALOG: dict = json.loads(CATALOG_PATH.read_text())

THEMES: dict = CATALOG["themes"]
PALETTES: dict = CATALOG["palettes"]
TEAMS: dict = CATALOG["teams"]
FONTS: list[str] = CATALOG["fonts"]
ALIASES: dict[str, str] = CATALOG["aliases"]

_HEX = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
_COLOR_SUFFIXES = (" colours", " colors", " colour", " color")


def _clean(raw: str) -> str:
    return " ".join(raw.strip().lower().replace("'", "").replace("\u2019", "").split())


def resolve_palette(raw: str) -> str:
    """Map a palette name, team abbreviation, or nickname to a catalog id."""
    text = _clean(str(raw))
    if text in ALIASES:
        return ALIASES[text]
    for suffix in _COLOR_SUFFIXES:
        if text.endswith(suffix):
            trimmed = text[: -len(suffix)].strip()
            if trimmed in ALIASES:
                return ALIASES[trimmed]
    known = ", ".join([*PALETTES, "teams", *TEAMS])
    raise ValueError(
        f"Unknown palette '{raw}'. Use a named palette ({', '.join(PALETTES)}), "
        f"'teams' for each team in its own colors, or a team abbreviation or nickname. "
        f"Known ids: {known}."
    )


def normalize_hex(raw: str) -> str:
    text = str(raw).strip()
    if not _HEX.match(text):
        raise ValueError(f"Accent must be a hex color like #FFC72C, not '{raw}'.")
    if len(text) == 4:
        text = "#" + "".join(ch * 2 for ch in text[1:])
    return text.lower()


def accent_pair(palette_id: str) -> dict[str, str]:
    """Accent hexes for light and dark themes. 'teams' keeps the default highlight."""
    if palette_id == "teams":
        return dict(PALETTES["default"]["accent"])
    if palette_id in PALETTES:
        return dict(PALETTES[palette_id]["accent"])
    return dict(TEAMS[palette_id]["accent"])


def palette_label(palette_id: str) -> str:
    if palette_id == "teams":
        return "Each team's colors"
    if palette_id in PALETTES:
        return PALETTES[palette_id]["label"]
    team = TEAMS[palette_id]
    return f"{team['full_name']} colors"


def normalize_style(raw: dict) -> dict:
    """Validate a set_style call. Unknown themes and palettes raise ValueError.

    When a palette is set without an explicit accent, the result carries the accent
    the UI will use (both modes, and the active one when theme is also set) and
    accent_locked is false so a later theme change can follow the palette.
    """
    if not isinstance(raw, dict):
        raise ValueError("set_style expects an object.")
    out: dict = {}
    theme_id = None
    palette_id = None

    if raw.get("theme") not in (None, ""):
        theme_id = _clean(str(raw["theme"]))
        if theme_id not in THEMES:
            raise ValueError(f"Unknown theme '{raw['theme']}'. Use one of: {', '.join(THEMES)}.")
        out["theme"] = theme_id

    if raw.get("palette") not in (None, ""):
        palette_id = resolve_palette(str(raw["palette"]))
        out["palette"] = palette_id

    if raw.get("font") not in (None, ""):
        font = str(raw["font"]).strip()
        match = next((name for name in FONTS if name.lower() == font.lower()), None)
        if match is None:
            raise ValueError(f"Unknown font '{raw['font']}'. Use one of: {', '.join(FONTS)}.")
        out["font"] = match

    for key in ("show_grid", "show_labels", "show_images"):
        if key in raw and raw[key] is not None:
            if not isinstance(raw[key], bool):
                raise ValueError(f"{key} must be true or false.")
            out[key] = raw[key]

    locked = False
    if raw.get("accent") not in (None, ""):
        out["accent"] = normalize_hex(str(raw["accent"]))
        locked = True
    out["accent_locked"] = locked

    if not locked and palette_id:
        pair = accent_pair(palette_id)
        out["accent_light"] = pair["light"]
        out["accent_dark"] = pair["dark"]
        if theme_id:
            mode = "dark" if THEMES[theme_id]["dark"] else "light"
            out["accent"] = pair[mode]
        label = palette_label(palette_id)
        if palette_id == "teams":
            out["note"] = (
                "Each team is drawn in its own colors. "
                f"Highlight accent is {pair['light']} on light themes and {pair['dark']} on dark themes."
            )
        else:
            out["note"] = (
                f"{label}: accent {pair['light']} on light themes and {pair['dark']} on dark themes."
            )
    return out


def style_tool_schema() -> dict:
    palette_ids = [*PALETTES, "teams", *TEAMS]
    return {
        "name": "set_style",
        "description": (
            "Change how charts look when the user asks about colors, theme, or font. "
            "Applies to the current chart and later ones. "
            "palette is a named palette, 'teams' (each team in its own colors), or a team "
            "abbreviation (LAL) or nickname (Lakers, Warriors). "
            "A team palette also sets the accent to that team's color for the active theme. "
            "Pass accent only when the user asks for a specific highlight color."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "theme": {"type": "string", "enum": list(THEMES)},
                "palette": {
                    "type": "string",
                    "enum": palette_ids,
                    "description": (
                        "Named palette (default, colorblind, cool, warm, mono), 'teams', "
                        "or a team abbreviation. Nicknames such as 'Lakers' or 'Warriors colors' also work."
                    ),
                },
                "accent": {
                    "type": "string",
                    "description": "Hex highlight color, e.g. #FFC72C. Omit to use the palette accent.",
                },
                "font": {"type": "string", "enum": FONTS},
                "show_grid": {"type": "boolean"},
                "show_labels": {"type": "boolean"},
                "show_images": {"type": "boolean", "description": "Player headshots / team logos."},
            },
        },
    }
