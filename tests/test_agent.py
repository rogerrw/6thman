"""Agent loop with a scripted fake Claude: clarifying question -> answer -> tools -> chart."""
from types import SimpleNamespace

from backend.agent import Agent, Session


def resp(blocks, stop):
    return SimpleNamespace(content=blocks, stop_reason=stop)


def tu(id_, name, inp):
    return {"type": "tool_use", "id": id_, "name": name, "input": inp}


class FakeClient:
    def __init__(self, script):
        self.script, self.calls = list(script), []
        self.messages = self

    def create(self, **kw):
        self.calls.append(kw)
        msgs = kw["messages"]
        # roles must alternate and every tool_use must be answered in the next message
        for a, b in zip(msgs, msgs[1:]):
            assert a["role"] != b["role"]
            if a["role"] == "assistant" and isinstance(a["content"], list):
                ids = {c["id"] for c in a["content"] if c["type"] == "tool_use"}
                got = {c["tool_use_id"] for c in b["content"] if isinstance(b["content"], list) and c.get("type") == "tool_result"}
                assert ids == got, (ids, got)
        return self.script.pop(0)


def test_question_then_chart():
    script = [
        resp([{"type": "text", "text": "Quick check."},
              tu("q1", "ask_user", {"question": "Which stats?", "options": ["Scoring", "All box score"]})], "tool_use"),
        resp([tu("t1", "get_player_career_stats", {"players": ["Stephen Curry"], "seasons": ["2025-26", "2026-27"]})], "tool_use"),
        resp([tu("t2", "transform_dataset", {"source": "career_curry", "name": "cmp",
                                             "melt": {"id_columns": ["SEASON_ID"], "value_columns": ["PTS", "FG3M"]}}),
              ], "tool_use"),
        resp([tu("t3", "create_chart", {"type": "bar", "dataset": "cmp", "title": "Curry", "x": "STAT",
                                        "y": "VALUE", "group": "SEASON_ID"}),
              tu("t4", "set_style", {"palette": "GSW", "theme": "dark"})], "tool_use"),
        resp([{"type": "text", "text": "Curry's scoring ticked up."}], "end_turn"),
    ]
    agent, s = Agent(client=FakeClient(script)), Session()
    ev = agent.run(s, "compare Curry 25-26 vs 26-27")
    assert [e["type"] for e in ev] == ["message", "question"]
    assert s.pending_question_id == "q1"
    ev = agent.run(s, "Scoring")
    types = [e["type"] for e in ev]
    assert "chart" in types and "style" in types and types[-1] == "message"
    assert s.pending_question_id is None


def test_tool_error_is_returned_to_model():
    script = [
        resp([tu("t1", "create_chart", {"type": "scatter", "dataset": "missing", "title": "x", "x": "a", "y": "b"})], "tool_use"),
        resp([{"type": "text", "text": "Let me fetch data first."}], "end_turn"),
    ]
    client = FakeClient(script)
    ev = Agent(client=client).run(Session(), "plot")
    assert any(e["type"] == "tool_error" for e in ev)
    last = client.calls[-1]["messages"][-2]["content"][0]
    assert last["is_error"] and "Unknown dataset" in last["content"]
