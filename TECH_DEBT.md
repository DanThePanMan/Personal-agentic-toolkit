# Technical Debt

Real structural debt to address when the triggering feature lands—not a request to refactor now.

## 1. Pass live model selection on chat requests

**Current state:** `backend/config.py` reads `OLLAMA_MODEL` once at import time and `backend/agent/chat.py` always uses that default model.

**Risk:** Live UI model selection (local model switching or remote providers) cannot change the active model without restarting FastAPI.

**Later direction:** Accept an optional `model` field on `ChatRequest` and fall back to `OLLAMA_MODEL` when omitted, rather than re-reading `.env` per request.

**Trigger:** When real local or remote model selection is implemented in the UI.
