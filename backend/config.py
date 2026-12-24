import os

from dotenv import load_dotenv

load_dotenv()

OLLAMA_BASE_URL = (os.getenv("OLLAMA_BASE_URL") or "http://127.0.0.1:11434").rstrip("/")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL") or "qwen3.5:9b"
DATABASE_PATH = os.getenv("DATABASE_PATH") or "data/toolkit.db"

_raw_context_length = os.getenv("OLLAMA_CONTEXT_LENGTH")
OLLAMA_CONTEXT_LENGTH: int | None = int(_raw_context_length) if _raw_context_length and _raw_context_length.isdigit() else None
