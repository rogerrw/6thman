import os, sys, tempfile
os.environ.setdefault("NBA_DATA_MODE", "mock")
os.environ.setdefault("NBA_CACHE_DIR", tempfile.mkdtemp())
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
