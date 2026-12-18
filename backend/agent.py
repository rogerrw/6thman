"""The agent loop: Claude + tools, with clarifying questions that pause the loop."""
from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field
from datetime import date

from . import config
from .datasets import DatasetStore
from .nba_data import DataError
from .tools import TOOLS, ToolRunner

SYSTEM_PROMPT = """You are 6thman, an NBA data-visualization agent. Users describe a chart in plain \
language; you fetch real NBA data with tools and render charts with create_chart.

Today is {today}. The current season is {season}; the previous season is {prev}. Seasons look like '2026-27'.

## Decide: ask or build
- If the request names the data AND the comparison clearly (e.g. "all players' plus-minus vs their team's \
wins for 2026-27"), build immediately. Pick the chart type yourself: relationship between two numbers -> \
scatter (with trendline); ranking/comparison of categories -> bar; change over time -> line; \
where shots come from -> shot_chart; many stats x many players/teams -> heatmap; exact values -> table.
- If key choices are open and would change the chart (which stats, per-game vs totals vs advanced, which \
chart, who to compare against), call ask_user ONCE with concise options before fetching. Example: "compare \
Curry's 2025-26 and 2026-27 stats" -> ask which stat set (scoring, shooting splits, playmaking, all box score, \
advanced) and offer chart styles (grouped bar, table, radar-like heatmap). Bundle choices into one question; \
never ask more than two questions in a row. Sensible defaults beat questions for minor details.

## Working with data
- Data tools save datasets and return a summary (columns + preview). Reference datasets by name.
- League-wide scatters: filter out small samples (e.g. min_games 20, or min_minutes 15 per game) and say so in \
the subtitle. PLUS_MINUS from league player stats is per game in PerGame mode. TEAM_W/TEAM_L are the player's \
current team's record.
- To compare a player across seasons stat-by-stat: get_player_career_stats with seasons, then \
transform_dataset melt (id_columns [SEASON_ID], value_columns [stats]) and a grouped bar with x=STAT, \
y=VALUE, group=SEASON_ID. Don't mix percentage stats (0-1) with counting stats on one axis: chart them \
separately or use a table.
- If a season has little or no data yet (it may be early in the season), say so plainly.
- If a tool errors, fix the call or explain the problem; never invent numbers.

## Charts and style
- Titles should be short and specific; put season, filters and units in the subtitle.
- Use label=PLAYER_NAME (or TEAM_ABBREVIATION) on scatters so points are identifiable; highlight players \
the user named.
- Use set_style only when the user asks about colors, theme, or fonts ("Warriors colors", "dark mode"). \
Team colors: set palette to the team abbreviation (GSW, LAL) or nickname. That also sets the accent; \
do not invent a separate accent unless the user names a specific highlight color. \
Each team in its own colors: set palette to "teams".
- After charting, reply in 1-3 sentences with the main takeaway (e.g. the correlation r) and offer one \
natural follow-up. Don't describe the chart's mechanics."""


@dataclass
class Session:
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    messages: list = field(default_factory=list)
    store: DatasetStore = field(default_factory=DatasetStore)
    # when the agent asked a question: tool results waiting to be sent alongside the answer
    pending_results: list | None = None
    pending_question_id: str | None = None


class Agent:
    def __init__(self, client=None, model: str | None = None):
        if client is None:
            import anthropic

            client = anthropic.Anthropic()
        self.client = client
        self.model = model or config.ANTHROPIC_MODEL

    def system_prompt(self) -> str:
        s = config.CURRENT_SEASON
        start = int(s[:4])
        return SYSTEM_PROMPT.format(today=date.today().isoformat(), season=s,
                                    prev=f"{start - 1}-{str(start)[-2:]}")

    def run(self, session: Session, user_text: str) -> list[dict]:
        """Process one user message. Returns UI events: message | chart | style | question | tool."""
        if session.pending_question_id:
            content = list(session.pending_results or [])
            content.append({"type": "tool_result", "tool_use_id": session.pending_question_id,
                            "content": f"User answered: {user_text}"})
            session.messages.append({"role": "user", "content": content})
            session.pending_results = session.pending_question_id = None
        elif session.messages and session.messages[-1]["role"] == "user":
            # previous run stopped right after tool results (step limit): keep roles alternating
            last = session.messages[-1]
            if isinstance(last["content"], str):
                last["content"] = [{"type": "text", "text": last["content"]}]
            last["content"].append({"type": "text", "text": user_text})
        else:
            session.messages.append({"role": "user", "content": user_text})

        runner = ToolRunner(session.store)
        events: list[dict] = []
        for _ in range(config.MAX_AGENT_STEPS):
            resp = self.client.messages.create(
                model=self.model, max_tokens=config.MAX_TOKENS, system=self.system_prompt(),
                tools=TOOLS, messages=session.messages,
            )
            blocks = [b.model_dump() if hasattr(b, "model_dump") else dict(b) for b in resp.content]
            blocks = [_clean_block(b) for b in blocks]
            session.messages.append({"role": "assistant", "content": blocks})

            for b in blocks:
                if b["type"] == "text" and b["text"].strip():
                    events.append({"type": "message", "text": b["text"].strip()})

            tool_uses = [b for b in blocks if b["type"] == "tool_use"]
            if resp.stop_reason != "tool_use" or not tool_uses:
                return events

            results, question = [], None
            for tu in tool_uses:
                if tu["name"] == "ask_user":
                    question = tu
                    continue
                events.append({"type": "tool", "name": tu["name"], "input": tu["input"]})
                try:
                    out, ui = runner.run(tu["name"], tu["input"])
                    results.append({"type": "tool_result", "tool_use_id": tu["id"],
                                    "content": json.dumps(out, default=str)})
                    if ui:
                        events.append(ui)
                except (DataError, KeyError, TypeError, ValueError) as e:
                    results.append({"type": "tool_result", "tool_use_id": tu["id"],
                                    "content": f"Error: {e}", "is_error": True})
                    events.append({"type": "tool_error", "name": tu["name"], "error": str(e)})

            if question:
                session.pending_results = results
                session.pending_question_id = question["id"]
                q = question["input"]
                events.append({"type": "question", "question": q.get("question", ""),
                               "options": q.get("options", []),
                               "allow_multiple": q.get("allow_multiple", False)})
                return events
            session.messages.append({"role": "user", "content": results})

        events.append({"type": "message", "text": "I hit my step limit for this request. "
                                                  "Try narrowing it down or ask me to continue."})
        return events


def _clean_block(b: dict) -> dict:
    """Keep only fields the Messages API accepts when the block is sent back."""
    if b["type"] == "text":
        return {"type": "text", "text": b["text"]}
    if b["type"] == "tool_use":
        return {"type": "tool_use", "id": b["id"], "name": b["name"], "input": b["input"]}
    return b
