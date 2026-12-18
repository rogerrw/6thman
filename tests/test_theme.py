"""Style calls resolve to catalog colors, or come back as a tool error."""
import pytest

from backend.theme import CATALOG, TEAMS, normalize_style, style_tool_schema
from backend.tools import TOOLS


def _contrast(a: str, b: str) -> float:
    def lum(h: str) -> float:
        h = h.lstrip("#")
        rgb = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]

        def f(v: float) -> float:
            return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4

        r, g, b = [f(v) for v in rgb]
        return 0.2126 * r + 0.7152 * g + 0.0722 * b

    hi, lo = sorted((lum(a), lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def test_lakers_nickname_on_dark_uses_gold():
    applied = normalize_style({"palette": "Lakers", "theme": "dark"})
    assert applied["palette"] == "LAL"
    assert applied["theme"] == "dark"
    assert applied["accent"] == "#fdb927"
    assert applied["accent_locked"] is False


def test_warriors_colors_phrase_resolves_abbreviation():
    applied = normalize_style({"palette": "Warriors colors"})
    assert applied["palette"] == "GSW"
    assert applied["accent_locked"] is False
    assert applied["accent_light"] == TEAMS["GSW"]["accent"]["light"]
    assert applied["accent_dark"] == "#ffc72c"
    assert "accent" not in applied


def test_vivid_is_rejected():
    with pytest.raises(ValueError, match="Unknown palette"):
        normalize_style({"palette": "vivid"})


def test_unknown_theme_is_rejected():
    with pytest.raises(ValueError, match="Unknown theme"):
        normalize_style({"theme": "neon"})


def test_explicit_accent_is_kept():
    applied = normalize_style({"palette": "LAL", "theme": "dark", "accent": "#112233"})
    assert applied["accent"] == "#112233"
    assert applied["accent_locked"] is True


def test_schema_lists_real_palettes_only():
    enum = style_tool_schema()["input_schema"]["properties"]["palette"]["enum"]
    assert "vivid" not in enum
    assert "default" in enum and "teams" in enum and "LAL" in enum
    assert [t["name"] for t in TOOLS].count("set_style") == 1


def test_team_marks_clear_their_backgrounds():
    surfaces = {"light": "#ffffff", "dark": "#191919"}
    for abbr, team in CATALOG["teams"].items():
        for mode, bg in surfaces.items():
            mark = team["accent"][mode]
            assert _contrast(mark, bg) >= 3, (abbr, mode, mark)
            assert len(set(team["series"][mode])) >= 3
