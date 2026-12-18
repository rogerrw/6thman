"""FastAPI app: the /api/chat endpoint. The UI is the Next.js app in frontend/.

Run:  uvicorn backend.main:app --reload --port 8000
"""
from __future__ import annotations

import json
import logging

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

from . import config
from .agent import Agent, Session

log = logging.getLogger("6thman")

app = FastAPI(title="6thman NBA chart agent")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:3000", "http://localhost:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)

SESSIONS: dict[str, Session] = {}
_agent: Agent | None = None


def get_agent() -> Agent:
    global _agent
    if _agent is None:
        _agent = Agent()
    return _agent


class ChatIn(BaseModel):
    message: str
    session_id: str | None = None


def _json(obj) -> Response:
    def default(o):
        if isinstance(o, (np.integer,)):
            return int(o)
        if isinstance(o, (np.floating,)):
            return None if np.isnan(o) else float(o)
        if isinstance(o, np.ndarray):
            return o.tolist()
        return str(o)

    return Response(json.dumps(obj, default=default, allow_nan=False), media_type="application/json")


@app.get("/")
def index():
    return {"ui": "http://127.0.0.1:3000", "api": "/api/chat"}


@app.get("/api/config")
def get_config():
    return {"season": config.CURRENT_SEASON, "data_mode": config.NBA_DATA_MODE, "model": config.ANTHROPIC_MODEL}


@app.post("/api/chat")
def chat(body: ChatIn):
    if not body.message.strip():
        raise HTTPException(400, "Empty message")
    session = SESSIONS.get(body.session_id or "") or Session()
    SESSIONS[session.id] = session
    try:
        events = get_agent().run(session, body.message.strip())
    except Exception as e:  # surface API/auth problems to the UI instead of a bare 500
        log.exception("agent failed")
        events = [{"type": "error", "text": f"{type(e).__name__}: {e}"}]
    return _json({"session_id": session.id, "events": events,
                  "datasets": session.store.listing(), "awaiting_answer": bool(session.pending_question_id)})


@app.post("/api/reset/{session_id}")
def reset(session_id: str):
    SESSIONS.pop(session_id, None)
    return {"ok": True}
