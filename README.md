# 6thman: an NBA chart agent

Type what you want to see in plain English. A Claude agent fetches the numbers from
stats.nba.com, picks a chart and draws it. If the request is open-ended, it asks you a
follow-up question first. Any chart can be restyled on the spot (theme, palette, team
colors, accent, font, labels, photos), switched between views, and exported as PNG or CSV.

| Prompt | What happens |
|---|---|
| *"All players' plus-minus vs. their team's wins for 2026-27"* | Specific enough, so it builds right away: a scatter with a trend line, Pearson r and labeled outliers |
| *"Compare Stephen Curry's 2025-26 stats with 2026-27"* | Open-ended, so it first asks which stat set and chart style, then draws a grouped bar or table |
| *"Curry shot chart this season"* | A drawn half court with makes/misses, hex hot zones (FG% vs. league average) or zone FG% |
| *"Heat map of every team's PTS, REB, AST, 3P%"* | Team × stat grid, normalized to SD from league average |
| *"Top 15 scorers as a table"* | Sortable table with headshots and per-column shading |
| *"Make it dark mode with Lakers colors"* | The agent restyles the chart (or use the toolbar yourself) |

Chart types: **scatter, bar (vertical/horizontal, grouped/stacked), line, histogram,
heatmap, shot chart, table**.

## Quick start

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env              # add your ANTHROPIC_API_KEY
uvicorn backend.main:app --reload --port 8000

# second terminal
cd frontend && npm install && npm run dev
# open http://127.0.0.1:3000
```

The Next.js app proxies `/api` to FastAPI (`FASTAPI_URL`, default `http://127.0.0.1:8000`).

No network access to stats.nba.com, or just want to try the UI? Run the API with generated data:
`NBA_DATA_MODE=mock uvicorn backend.main:app --reload --port 8000` (the header shows "MOCK DATA").

Tests (offline, using mock data and a scripted fake Claude): `pytest -q`

## How it works

```
browser (frontend/, Next.js)             backend/
┌──────────────────────┐   /api/chat   ┌───────────────────────────────────────────┐
│ chat + question chips│ ────────────► │ agent.py   Claude tool-use loop            │
│ chart stage (Plotly) │ ◄──────────── │ tools.py   tool schemas + implementations  │
│ theme/palette/export │   events      │ datasets.py named DataFrames + transforms  │
└──────────────────────┘               │ charts.py  spec → render payload (+stats)  │
                                       │ nba_data.py nba_api wrappers + disk cache  │
                                       └───────────────────────────────────────────┘
```

**The agent never sees full tables.** Each data tool saves a pandas DataFrame under a
name in the session and returns only a summary: columns, row count and a few sample rows.
The agent then reshapes data with `transform_dataset` and charts it by name with
`create_chart`. This keeps token use flat whether a dataset has 30 rows or 900 shots.

**Clarifying questions pause the loop.** `ask_user` is a tool. When Claude calls it, the
backend stops and sends the question and its options to the UI, where they show as
clickable chips. Your answer goes back as that tool's result, so the conversation stays
valid for the Messages API.

**Style lives in the browser.** The backend returns data and a chart *spec*, never
painted colors. Themes, palettes, and all 30 teams' colors live in
[`shared/theme.json`](shared/theme.json). The UI resolves that catalog at render time
(series, accent, heatmap scale), so restyling is instant and doesn't need another agent
call. `set_style` is checked against the same file: a team nickname like "Lakers" becomes
`LAL` and sets that team's accent (purple on light themes, gold on dark), and an unknown
palette such as `vivid` comes back as a tool error instead of being ignored.

### Tools the agent has

| Tool | Source |
|---|---|
| `find_player` | static player list, falls back to `CommonAllPlayers` |
| `get_league_player_stats` | `LeagueDashPlayerStats`, plus `LeagueDashTeamStats` merged in as `TEAM_W/TEAM_L/TEAM_W_PCT` |
| `get_team_stats` | `LeagueDashTeamStats` (Base or Advanced, etc.) |
| `get_player_career_stats` | `PlayerCareerStats` (one or more players, optional season filter; traded seasons collapse to the TOT row) |
| `get_player_game_log` | `PlayerGameLog` |
| `get_shot_chart_data` | `ShotChartDetail` |
| `transform_dataset` | concat · join · filter · compute (+ − × ÷) · group/aggregate · melt · select · rename · sort · limit |
| `create_chart` | builds the render payload; computes regression/r for scatters and zone splits for shot charts |
| `set_style` | theme / palette / accent / font / toggles |
| `ask_user` | clarifying question with options |

Transforms are declarative JSON, not code, so nothing the model writes gets `eval`'d.

## Extending

- **New data source:** add a method to `LiveProvider` (and `MockProvider` if you want
  tests), add a `t_<name>` method and a schema entry in `tools.py`.
- **New chart type:** add a builder in `backend/charts.py` (`CHART_TYPES`) and a renderer
  in `frontend/lib/charts.ts` (`draw()` dispatch).
- **Behavior:** the agent's rules (when to ask and when to build, how to pick a chart
  type, defaults like minimum games) are in `SYSTEM_PROMPT` in `backend/agent.py`.
- **Colors:** edit `shared/theme.json` (or change `scripts/build_theme_catalog.py` and
  re-run it). `backend/theme.py` and `frontend/lib/theme.ts` both read that file.

## Notes and limits

- **stats.nba.com is unofficial and touchy.** It often blocks cloud, datacenter and VPN
  IPs and rate-limits bursts. Run it from a home network or set `NBA_API_PROXY`.
  Responses are cached on disk in `.cache/` for 6 hours by default.
- Early in a season some endpoints return few or no rows. The agent is told to say so
  rather than make up numbers.
- Sessions are kept in memory. A restart clears them, and they aren't shared across
  workers. For a multi-user deployment, move `SESSIONS` into Redis or a database.
- Headshots and logos load from cdn.nba.com. Turn off **Photos** if you need offline use or
  clean exports.
