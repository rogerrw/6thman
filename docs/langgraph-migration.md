# Moving the 6thman agent to LangGraph: a step-by-step guide

You'll replace the hand-written Claude loop in `backend/agent.py` with a LangGraph agent.
When you're done:

- **Any model provider** (Claude, OpenAI, a free local model through Ollama) is picked in `.env`.
- **Sessions survive restarts.** Conversations are saved in SQLite, and datasets are saved next to them.
- **`ask_user` is a real pause** (`interrupt()`) instead of hand-written bookkeeping.
- **The frontend doesn't change.** `/api/chat` keeps returning the same JSON shape.

The work is split into 8 steps. Each one ends with a **✅ Check** and a commit, so the app keeps
working along the way. Answers are folded under **Show solution**: try each step first, then
compare.

---

## The big picture

**What stays the same:** `nba_data.py`, `datasets.py`, `charts.py`, the tool *implementations* in
`tools.py` (`ToolRunner`), and the Next.js UI in `frontend/`.

**What changes:**

| File | Today | After |
|---|---|---|
| `backend/config.py` | `ANTHROPIC_MODEL` | `LLM_PROVIDER`, `LLM_MODEL`, a folder for saved sessions |
| `backend/llm.py` (new) | n/a | builds the chat model for the chosen provider |
| `backend/lc_tools.py` (new) | n/a | wraps the 10 existing tools as LangChain tools |
| `backend/sessions.py` (new) | n/a | saves and loads each session's `DatasetStore` |
| `backend/agent.py` | hand-written loop | builds a LangGraph agent and turns its messages into UI events |
| `backend/main.py` | `SESSIONS` dict | thread ids + the SQLite checkpointer |
| `tests/test_agent.py` | fake Anthropic client | fake LangChain chat model |

**Before → after: how a request flows**

```
Today:   main.py → Agent.run(session, text) → loop { client.messages.create → ToolRunner.run }
After:   main.py → Agent.run(thread_id, text) → graph.invoke(...) ⇄ checkpointer (SQLite)
                                                   └─ tools node → lc_tools → ToolRunner.run
```

### 5 LangGraph ideas you'll use

1. **Agent graph.** `create_agent(model, tools, system_prompt=..., checkpointer=...)` gives you a
   finished graph: a *model* node that calls the LLM and a *tools* node that runs whatever tools
   the model asked for. They loop until the model answers without calling a tool. That's the same
   loop `agent.py` has today.
2. **State = a list of messages.** `HumanMessage` (the user), `AIMessage` (the model; tool requests
   are in `.tool_calls`), `ToolMessage` (a tool's result, matched by `tool_call_id`).
3. **Thread id.** Every `invoke` passes `config={"configurable": {"thread_id": ...}}`. The
   checkpointer saves the state under that id after every step. Same id next time = same
   conversation. **Our `session_id` becomes the `thread_id`.**
4. **`interrupt(value)`** inside a tool stops the graph and saves it. `invoke` returns with
   `result["__interrupt__"]` holding `value`. Later, `invoke(Command(resume=answer), config)`
   restarts that tool, and this time `interrupt()` *returns* `answer`.
5. **`recursion_limit`.** It caps graph steps. One model call + one tools run = 2 steps, so the old
   `MAX_AGENT_STEPS = 12` becomes about `recursion_limit = 25`. Going past it raises
   `GraphRecursionError`.

> **Versions matter.** LangChain/LangGraph 1.x moved things around. This guide targets
> **langchain 1.x / langgraph 1.x**. If an import below fails, check
> https://docs.langchain.com for the current name before changing anything else.

---

## Step 0: Branch and dependencies

1. Create a branch:
   ```bash
   git switch -c langgraph-agent
   ```
2. Add to `requirements.txt` (keep `anthropic`; `langchain-anthropic` uses it):
   ```
   langchain>=1.0
   langgraph>=1.0
   langgraph-checkpoint-sqlite>=2.0
   langchain-anthropic>=1.0
   langchain-openai>=1.0      # optional: only if you'll use OpenAI
   langchain-ollama>=1.0      # optional: only if you'll use a local model
   ```
3. Install:
   ```bash
   source .venv/bin/activate
   pip install -r requirements.txt
   ```
4. Check that the imports you'll need exist in the versions you got:
   ```bash
   python -c "from langchain.agents import create_agent; \
   from langchain.chat_models import init_chat_model; \
   from langchain_core.tools import StructuredTool; \
   from langgraph.types import interrupt, Command; \
   from langgraph.config import get_config; \
   from langgraph.errors import GraphRecursionError; \
   from langgraph.checkpoint.sqlite import SqliteSaver; \
   from langgraph.checkpoint.memory import InMemorySaver; print('ok')"
   ```
5. Pin what you installed so a future release can't break you. Run `pip freeze | grep -iE "langchain|langgraph"`
   and change the `>=` lines to the exact versions (`==`).

**✅ Check:** the import line prints `ok`, and `pytest -q` still passes (12 tests). Nothing uses
the new packages yet.

**Commit:** `Add LangChain and LangGraph dependencies`

---

## Step 1: Settings for provider, model and saved sessions

In `backend/config.py`, replace the `ANTHROPIC_MODEL` line with:

- `LLM_PROVIDER`: `anthropic` (default), `openai` or `ollama`
- `LLM_MODEL`: default `claude-sonnet-5-5`. Fall back to the old `ANTHROPIC_MODEL` variable so
  existing `.env` files keep working.
- `SESSIONS_DIR`: where datasets are saved, default `.cache/sessions`
- `CHECKPOINT_DB`: the SQLite file for conversations, default `.cache/checkpoints.sqlite`
- `RECURSION_LIMIT`, default `25`. It will replace `MAX_AGENT_STEPS`, but keep that one until
  step 5: the old `agent.py` still uses it.

Then:
- In `main.py`, `/api/config` returns `config.ANTHROPIC_MODEL`. Change it to `config.LLM_MODEL`.
- Update `.env.example` to document the new variables. Note there that `ANTHROPIC_API_KEY` is needed
  only for `anthropic`, `OPENAI_API_KEY` only for `openai`, and nothing for `ollama`.

<details><summary>Show solution</summary>

```python
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "anthropic").lower()
LLM_MODEL = os.getenv("LLM_MODEL") or os.getenv("ANTHROPIC_MODEL", "claude-sonnet-5-5")
MAX_TOKENS = int(os.getenv("AGENT_MAX_TOKENS", "4096"))
MAX_AGENT_STEPS = int(os.getenv("AGENT_MAX_STEPS", "12"))   # remove in step 5
RECURSION_LIMIT = int(os.getenv("AGENT_RECURSION_LIMIT", "25"))

_ROOT = Path(__file__).resolve().parent.parent
SESSIONS_DIR = Path(os.getenv("SESSIONS_DIR", _ROOT / ".cache" / "sessions"))
CHECKPOINT_DB = Path(os.getenv("CHECKPOINT_DB", _ROOT / ".cache" / "checkpoints.sqlite"))
```
</details>

**✅ Check:** `pytest -q` still passes.

**Commit:** `Add provider, model and session storage settings`

---

## Step 2: `backend/llm.py`: one function that builds the model

Write `make_model()` returning a LangChain chat model for `config.LLM_PROVIDER` and
`config.LLM_MODEL`.

- Use `init_chat_model(model_name, model_provider=provider, max_tokens=...)`. It loads the
  right integration package (`langchain-anthropic`, `langchain-openai`, `langchain-ollama`) for you.
- **Always pass `max_tokens=config.MAX_TOKENS`.** Some integrations default to a low value, and a
  chart spec cut off halfway is a confusing bug.
- Ollama doesn't take `max_tokens`. Its option is called `num_predict`. Handle that one case.

<details><summary>Show solution</summary>

```python
"""Builds the chat model for the configured provider."""
from langchain.chat_models import init_chat_model

from . import config


def make_model():
    kwargs = {}
    if config.LLM_PROVIDER == "ollama":
        kwargs["num_predict"] = config.MAX_TOKENS
    else:
        kwargs["max_tokens"] = config.MAX_TOKENS
    return init_chat_model(config.LLM_MODEL, model_provider=config.LLM_PROVIDER, **kwargs)
```
</details>

**✅ Check** (needs credits for Claude; or use Ollama: `brew install ollama`, `ollama pull qwen3`,
then `LLM_PROVIDER=ollama LLM_MODEL=qwen3`):
```bash
python -c "from backend.llm import make_model; print(make_model().invoke('Say hi in 3 words').text)"
```

**Commit:** `Add chat model factory for Anthropic, OpenAI and Ollama`

---

## Step 3: `backend/sessions.py`: save each session's datasets

The checkpointer saves *messages*, but the DataFrames live in a `DatasetStore`. If the server
restarts, the conversation comes back but its datasets don't, and the agent breaks on "Unknown
dataset". So each thread's store gets saved to disk too.

Write three functions:

- `get_store(thread_id) -> DatasetStore`: return it from an in-memory dict. On a miss, load it
  from `SESSIONS_DIR / f"{thread_id}.pkl"` if the file exists, else create an empty one.
- `save_store(thread_id)`: pickle the store to that file. You'll call it after every request.
- `delete_store(thread_id)`: drop it from the dict and delete the file. Used by `/api/reset`.

Tips:
- `pickle` is fine here: these are files your own server wrote. Don't ever load pickles from
  anywhere else.
- **Validate `thread_id` before using it in a path.** It comes from the browser. Only accept the
  hex format `uuid4().hex` produces, e.g. `re.fullmatch(r"[0-9a-f]{32}", thread_id)`, and raise
  `ValueError` otherwise.
- `SESSIONS_DIR.mkdir(parents=True, exist_ok=True)` before writing.

**✅ Check:** write a small test in `tests/test_sessions.py`: put a DataFrame in
`get_store("a"*32)`, call `save_store`, clear the in-memory dict, call `get_store` again and
assert the dataset is back. Also assert that `get_store("../etc")` raises `ValueError`.
Use pytest's `monkeypatch` to point `config.SESSIONS_DIR` at `tmp_path`.

**Commit:** `Save session datasets to disk`

---

## Step 4: `backend/lc_tools.py`: wrap the existing tools

**Goal:** turn the 10 entries in `tools.TOOLS` into LangChain tools without rewriting them.
`ToolRunner` still does the work.

### 4a. One generic wrapper for the 9 normal tools

For each entry in `TOOLS` except `ask_user`, build a
`StructuredTool.from_function(...)` with:

- `name=` and `description=` from the entry
- `args_schema=` the entry's `input_schema` (a plain JSON-schema dict is accepted)
- `response_format="content_and_artifact"`. The function then returns a pair:
  **content** (the string the *model* sees) and **artifact** (data the model *never* sees, kept on
  the `ToolMessage`). That's exactly the `(result_for_model, ui_event)` pair `ToolRunner.run`
  already returns.

Inside the function:
1. Find the session: `thread_id = get_config()["configurable"]["thread_id"]`, then
   `store = sessions.get_store(thread_id)`.
2. Run `ToolRunner(store).run(name, kwargs)`.
3. Return `(json.dumps(out, default=str), ui_event)`.
4. On `DataError, KeyError, TypeError, ValueError`, return
   `(f"Error: {e}", {"type": "tool_error", "name": name, "error": str(e)})`. This is the same
   behavior as today: the model sees the error and can fix its call, and the UI shows the error.

> **Pitfall: closures in a loop.** If you write `for spec in TOOLS: def fn(**kw): ... spec["name"]`,
> every function ends up with the *last* name. Build each tool in a helper function
> (`def make_tool(spec): ...`) so each one captures its own `spec`.

> **Pitfall: numpy in artifacts.** Chart payloads can contain numpy numbers, which the
> checkpointer may not be able to save. Make the artifact plain JSON first:
> `json.loads(json.dumps(ui, default=...))`, reusing the `default` function from `main._json`.
> Move that function into a small shared module (`backend/jsonsafe.py`) so `main.py` and
> `lc_tools.py` both import it.

### 4b. `ask_user` with `interrupt()`

`ask_user` doesn't call `ToolRunner`. Its whole body is:

```python
answer = interrupt({"question": question, "options": options or [], "allow_multiple": allow_multiple})
return f"User answered: {answer}", None
```

What happens at run time:
1. First time: `interrupt()` stops the graph. Your `Agent.run` gets the dict back in
   `result["__interrupt__"]` and shows it as a question.
2. When the user answers, `Agent.run` calls `invoke(Command(resume=answer_text), config)`.
   LangGraph **runs `ask_user` again from the top**, and this time `interrupt()` returns
   `answer_text`.

> **Rule for interrupt tools:** because the body runs twice, put nothing with side effects before
> `interrupt()`. Ours has none.

> **Edge case:** if the model calls `ask_user` *in the same turn* as another tool, that tool may
> run again on resume too. The system prompt already tells the model to ask before fetching, so
> this is rare and harmless (a repeated data fetch is cached).

### 4c. Export

End the file with `def build_tools() -> list: ...` returning all 10 tools.

<details><summary>Show solution</summary>

```python
"""The existing tools from tools.py, wrapped as LangChain tools."""
from __future__ import annotations

import json

from langchain_core.tools import StructuredTool
from langgraph.config import get_config
from langgraph.types import interrupt

from . import sessions
from .jsonsafe import to_jsonable
from .nba_data import DataError
from .tools import TOOLS, ToolRunner


def _ask_user(question: str, options: list | None = None, allow_multiple: bool = False):
    answer = interrupt({"question": question, "options": options or [], "allow_multiple": allow_multiple})
    return f"User answered: {answer}", None


def _make_tool(spec: dict) -> StructuredTool:
    name = spec["name"]

    if name == "ask_user":
        func = _ask_user
    else:
        def func(**kwargs):
            thread_id = get_config()["configurable"]["thread_id"]
            try:
                out, ui = ToolRunner(sessions.get_store(thread_id)).run(name, kwargs)
            except (DataError, KeyError, TypeError, ValueError) as e:
                return f"Error: {e}", {"type": "tool_error", "name": name, "error": str(e)}
            return json.dumps(out, default=str), (to_jsonable(ui) if ui else None)

    return StructuredTool.from_function(
        func=func, name=name, description=spec["description"],
        args_schema=spec["input_schema"], response_format="content_and_artifact",
    )


def build_tools() -> list[StructuredTool]:
    return [_make_tool(spec) for spec in TOOLS]
```
`backend/jsonsafe.py`:
```python
import json

import numpy as np


def default(o):
    if isinstance(o, np.integer):
        return int(o)
    if isinstance(o, np.floating):
        return None if np.isnan(o) else float(o)
    if isinstance(o, np.ndarray):
        return o.tolist()
    return str(o)


def to_jsonable(obj):
    return json.loads(json.dumps(obj, default=default))
```
</details>

**✅ Check:** `python -c "from backend.lc_tools import build_tools; print([t.name for t in build_tools()])"`
prints all 10 names. (You can't easily call a tool outside a graph yet, because `get_config()` needs
a running graph. Step 6's tests cover that.)

**Commit:** `Wrap agent tools as LangChain tools; ask_user uses interrupt`

---

## Step 5: Rewrite `backend/agent.py`

Keep `SYSTEM_PROMPT` exactly as it is. Delete `Session`, `_clean_block`, and the loop in `run`.

### 5a. Building the graph

```python
class Agent:
    def __init__(self, model=None, checkpointer=None): ...
```

- `model` defaults to `llm.make_model()`. (Tests will pass a fake one.)
- `checkpointer` defaults to `None` for now. `main.py` passes the SQLite one in step 7.
- `self.graph = create_agent(model, build_tools(), system_prompt=..., checkpointer=checkpointer)`.

> The system prompt includes today's date. Build it with the date when the graph is created, and
> rebuild the graph if `date.today()` changed since then. Building is cheap.

### 5b. `run(thread_id, user_text) -> list[dict]`

This is the heart of the change. Do it in this order:

1. `cfg = {"configurable": {"thread_id": thread_id}, "recursion_limit": config.RECURSION_LIMIT}`
2. `snap = self.graph.get_state(cfg)`. Read the saved state *before* running:
   - `before = len(snap.values.get("messages", []))`: so you can find the *new* messages later.
   - **Paused on a question?** If `snap.interrupts` is non-empty, the input is
     `Command(resume=user_text)`.
   - **Otherwise** the input is `{"messages": [HumanMessage(user_text)]}`.
3. **Fix dangling tool calls first.** If a previous run hit the step limit, the last saved message
   can be an `AIMessage` whose `tool_calls` never got `ToolMessage`s. Every provider rejects that
   history. Before your `HumanMessage`, add a
   `ToolMessage(content="Cancelled: step limit reached.", tool_call_id=tc["id"])` for each
   unanswered call. (The old code had a similar fix-up for the same reason.)
4. `result = self.graph.invoke(input, cfg)`, wrapped in `try/except GraphRecursionError`. On that
   error, read the state again with `get_state` and use its messages, then add the old "I hit my
   step limit…" message at the end.
5. Turn `result["messages"][before:]` into events (5c).
6. If `result.get("__interrupt__")` is non-empty, take `result["__interrupt__"][0].value` and
   append `{"type": "question", **value}`.
7. `sessions.save_store(thread_id)`, then return the events.

### 5c. Messages → the UI events the frontend already understands

Walk the new messages in order:

| Message | Events |
|---|---|
| `AIMessage` | if `msg.text.strip()`: `{"type": "message", "text": ...}`; then for each `tc` in `msg.tool_calls` **except `ask_user`**: `{"type": "tool", "name": tc["name"], "input": tc["args"]}` |
| `ToolMessage` | if `msg.artifact` is a dict, append it as is (it's already a `chart`, `style` or `tool_error` event) |
| `HumanMessage` | nothing |

> `msg.text` is a **property** in langchain-core 1.x (in 0.3 it was a method, `msg.text()`). Use it
> instead of `msg.content`: with Claude, `content` can be a list of blocks.

### 5d. Two small helpers `main.py` will need

- `is_waiting(thread_id) -> bool`: `bool(self.graph.get_state(cfg).interrupts)`
- `forget(thread_id)`: `self.graph.checkpointer.delete_thread(thread_id)` (if there is a
  checkpointer) and `sessions.delete_store(thread_id)`

**✅ Check:** the old `tests/test_agent.py` will now fail. That's expected; step 6 rewrites it. Do a
quick manual run instead (needs a working model from step 2):
```python
from langgraph.checkpoint.memory import InMemorySaver
from backend.agent import Agent
a = Agent(checkpointer=InMemorySaver())
print(a.run("a" * 32, "compare Curry's last two seasons"))   # expect a "question" event
print(a.run("a" * 32, "Scoring, grouped bar"))               # expect "tool" events, then a "chart"
```
Run with `NBA_DATA_MODE=mock` if stats.nba.com is blocked.

**Commit:** `Replace hand-written agent loop with a LangGraph agent`

---

## Step 6: Rewrite the agent tests

The old tests drove a fake Anthropic client. Now you need a fake **LangChain chat model** that
returns scripted `AIMessage`s.

```python
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage


class ScriptedModel(GenericFakeChatModel):
    def bind_tools(self, tools, **kwargs):   # create_agent calls this; the fake doesn't need tools
        return self


def call(id_, name, args):
    return {"id": id_, "name": name, "args": args, "type": "tool_call"}


model = ScriptedModel(messages=iter([
    AIMessage(content="Quick check.", tool_calls=[call("q1", "ask_user", {"question": "Which stats?",
                                                                           "options": ["Scoring"]})]),
    AIMessage(content="", tool_calls=[call("t1", "get_player_career_stats", {...})]),
    # ... same script as the old test ...
    AIMessage(content="Curry's scoring ticked up."),
]))
```

Port the two existing tests, using `Agent(model=model, checkpointer=InMemorySaver())` and a fixed
thread id:

1. **`test_question_then_chart`**: first `run` returns `["message", "question"]` and
   `is_waiting(tid)` is `True`. Second `run("Scoring")` includes `chart` and `style`, ends with a
   `message`, and `is_waiting(tid)` is `False`.
2. **`test_tool_error_is_returned_to_model`**: a `create_chart` call on a missing dataset produces
   a `tool_error` event, and the saved state contains a `ToolMessage` whose content starts with
   `Error:` and mentions `Unknown dataset`. (Read it with `agent.graph.get_state(cfg)`.)

Then add the two tests that are the point of this migration:

3. **Survives a restart:** run the first half of test 1 with one `Agent`, then build a *new* `Agent`
   with the *same* checkpointer and a fresh copy of the remaining script, clear the in-memory
   dataset dict in `sessions`, and finish the conversation. The chart must still render, which
   proves the datasets were loaded back from disk.
4. **Step limit:** set `config.RECURSION_LIMIT` low with `monkeypatch`, script a model that calls a
   tool forever, and assert the last event is the step-limit message. Then send another message
   and assert it doesn't crash (that's your dangling-tool-call fix from 5b).

Use `monkeypatch` to point `config.SESSIONS_DIR` at `tmp_path` in every test.

> If `GenericFakeChatModel` complains about a missing method in your version, look at the import
> error. The fix is usually one more override like `bind_tools`.

**✅ Check:** `pytest -q` is fully green.

**Commit:** `Port agent tests to a fake LangChain model; test restarts and step limit`

---

## Step 7: Update `backend/main.py`

1. **The checkpointer.** Create it once at startup:
   ```python
   import sqlite3
   from langgraph.checkpoint.sqlite import SqliteSaver

   config.CHECKPOINT_DB.parent.mkdir(parents=True, exist_ok=True)
   checkpointer = SqliteSaver(sqlite3.connect(config.CHECKPOINT_DB, check_same_thread=False))
   ```
   `check_same_thread=False` is needed because FastAPI runs normal `def` endpoints in a thread pool.
   Pass `checkpointer` into `Agent(...)` in `get_agent()`.
2. **Delete `SESSIONS`** and `from .agent import Session`.
3. **`/api/chat`:**
   - `thread_id = body.session_id or uuid.uuid4().hex`
   - If `session_id` came from the browser and isn't valid hex, start a new thread instead of
     erroring. (Easiest: catch the `ValueError` from `sessions`.)
   - `events = get_agent().run(thread_id, message)`, keeping the existing `try/except` that turns
     errors into an `error` event.
   - Return the **same shape as before**: `session_id=thread_id`,
     `datasets=sessions.get_store(thread_id).listing()`,
     `awaiting_answer=get_agent().is_waiting(thread_id)`.
4. **`/api/reset/{session_id}`:** call `get_agent().forget(session_id)`.
5. `_json` can now import `default` from `backend/jsonsafe.py` instead of defining it.

**✅ Check, end to end:**
```bash
NBA_DATA_MODE=mock uvicorn backend.main:app --reload
```
1. Ask *"compare Curry's last two seasons"*. Question chips appear.
2. Click an answer. A chart appears.
3. **Stop the server (Ctrl+C) and start it again.** Without reloading the page, type
   *"make it a table instead"*. It should work, using the datasets from before the restart.
4. Click the reset/new-chat button, then check that the thread's `.pkl` file in
   `.cache/sessions/` is gone.

**Commit:** `Store sessions with the LangGraph SQLite checkpointer`

---

## Step 8: Try other providers, then update the docs

1. **Ollama (free, local):** `ollama pull qwen3`, then in `.env`:
   `LLM_PROVIDER=ollama`, `LLM_MODEL=qwen3`. Run the same three prompts from step 7.
   Expect more mistakes than with Claude (wrong column names, skipped `ask_user`). The tool-error
   path from step 4 is what lets it recover.
2. **OpenAI (optional):** `LLM_PROVIDER=openai`, `LLM_MODEL=<a current model>`, `OPENAI_API_KEY=...`.
3. **If a provider rejects a tool schema:** some providers (Gemini especially) reject JSON-schema
   features like `anyOf` or `default`. `STR_OR_LIST` in `tools.py` uses `anyOf`. Fix it in the
   schema, e.g. make it always an array, rather than adding provider-specific code.
4. **README:** update the Quick start (provider choice; a key is needed only for paid providers),
   the "How it works" diagram, the "Clarifying questions pause the loop" paragraph (now
   `interrupt()`), and remove the note that sessions are lost on restart.
5. `.gitignore` already ignores `.cache/`, which now also holds the checkpoint database and the
   session files. Confirm with `git status` that neither shows up.

**✅ Check:** `pytest -q` passes, and `git status` shows no `.cache/` files.

**Commit:** `Document provider choice and saved sessions`

Then push the branch and open a pull request: `git push -u origin langgraph-agent`.

---

## If you get stuck

| Symptom | Likely cause |
|---|---|
| `KeyError: 'thread_id'` inside a tool | `invoke` was called without `config={"configurable": {"thread_id": ...}}` |
| The question never appears | `ask_user` isn't calling `interrupt()`, or `run` isn't reading `result["__interrupt__"]` |
| After answering, the agent asks the same question again | You sent a new `HumanMessage` instead of `Command(resume=...)`: check `snap.interrupts` |
| Provider 400: "tool_use ids without tool_result" | Dangling tool calls after a step limit: step 5b point 3 |
| Every tool has the same name | The closure-in-a-loop pitfall in step 4a |
| Checkpointer error saving a chart | numpy values in the artifact: step 4a's `to_jsonable` |
| Reply cut off mid-sentence or mid-tool-call | `max_tokens` not passed to the model: step 2 |
| `AttributeError: 'function' object has no attribute 'strip'` | `msg.text` vs `msg.text()`: you're on an older langchain-core |
| `Unknown dataset` after a restart | `save_store` isn't called at the end of `run`, or `get_store` doesn't load from disk |
