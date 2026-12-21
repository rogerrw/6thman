"""Runtime settings, read from environment variables (see .env.example)."""
import os
from pathlib import Path

try:  # optional: load a local .env if python-dotenv is installed
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:
    pass


LLM_PROVIDER = os.getenv("LLM_PROVIDER", "ollama").lower()
LLM_MODEL = os.getenv("LLM_MODEL", "llama3.1:latest") or os.getenv("ANTHROPIC_MODEL", "claude-sonnet-5-5:latest")
MAX_TOKENS = int(os.getenv("AGENT_MAX_TOKENS", "4096"))
MAX_AGENT_STEPS = int(os.getenv("AGENT_MAX_STEPS", "12"))
RECURSION_LIMIT = int(os.getenv("RECURSION_LIMIT", "25"))

_ROOT = Path(__file__).resolve().parent.parent
SESSIONS_DIR = Path(os.getenv("SESSIONS_DIR", _ROOT / ".cache" / "sessions"))
CHECKPOINT_DB = Path(os.getenv("CHECKPOINT_DB", _ROOT / ".cache" / "checkpoints.sqlite"))

# "live" hits stats.nba.com through nba_api; "mock" uses generated data (offline dev/tests).
NBA_DATA_MODE = os.getenv("NBA_DATA_MODE", "live").lower()
CACHE_DIR = Path(os.getenv("NBA_CACHE_DIR", Path(__file__).resolve().parent.parent / ".cache"))
CACHE_TTL_SECONDS = int(os.getenv("NBA_CACHE_TTL", str(6 * 3600)))
NBA_API_TIMEOUT = int(os.getenv("NBA_API_TIMEOUT", "30"))
NBA_API_PROXY = os.getenv("NBA_API_PROXY") or None  # stats.nba.com often blocks cloud IPs

# Season the agent treats as "this season" when the user doesn't say.
CURRENT_SEASON = os.getenv("NBA_CURRENT_SEASON", "2026-27")
