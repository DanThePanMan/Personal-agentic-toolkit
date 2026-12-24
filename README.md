# Personal-agentic-toolkit

An ever growing agentic AI powered toolkit that helps with my daily activities.

## Backend

The first backend feature is a FastAPI conversations API with local SQLite persistence
and token-based compaction backed by a local Ollama model.

### Setup

1. Install [uv](https://docs.astral.sh/uv/).
2. Create the project environment and install its packages:

   ```powershell
   uv sync
   ```

3. Copy `.env.example` to `.env` and set `OLLAMA_MODEL` to an installed Ollama model.
4. Start Ollama and make sure the selected model is available.
5. Start the API from the repository root:

   ```powershell
   uv run uvicorn backend.main:app --reload
   ```

### Desktop app

Install the Node.js LTS version from [nodejs.org](https://nodejs.org/). Then
open a new PowerShell window.

Install Ollama and download the configured model once:

```powershell
ollama pull qwen3.5:9b
```

Start the desktop app from the repository root:

```powershell
.\start.ps1
```

The script syncs the Python environment and launches the desktop app (run `npm --prefix app install` once first). Use the Ollama switch in the app header to start and stop Ollama.

### Conversations endpoints

```text
GET    /api/v1/conversations
POST   /api/v1/conversations
GET    /api/v1/conversations/{id}
PATCH  /api/v1/conversations/{id}
DELETE /api/v1/conversations/{id}
POST   /api/v1/conversations/{id}/messages
POST   /api/v1/conversations/{id}/compact
```

```json
{
  "message": "Explain FastAPI."
}
```

Messages and compaction summaries are stored locally in SQLite (under the Electron `userData` folder when launched via the desktop app, or `DATABASE_PATH` / `data/toolkit.db` standalone). When active tokens reach 75% of the Ollama model's context window, older turns are automatically compacted into a summary while keeping up to 25% of the window verbatim.


funcitonalities planned:
 - do like a mountain top graphic with aurora. with shooting stars only on the first screen. self deisnged no ai
 - basic chat window + toggle ollama/hosted backend (plus compaction) (chat, local SQLite storage, multi-chat sidebar, and compaction done; hosted backend toggle deferred) (done now except for remote)
 
 - search assistant + notetaking (searxng)
 - "at a glance" page, centralizes all student portal + calendar, shows all deadliens and info, uses AI to summarize, should work for most canaian universities
 - sync with notion+obsidian
 - automatic calendar mcp call + push notificaiton

other funcitonalities for the future
 - daily brief pushed to phone, with my calendar event, to do, plan for the day, unread emails, etc.
 - integration with other mcp
 - assignment assistant (tracking + resource gather)
 - integrate push notification for assignment deadlines
 - voice activated something idk

 architecture planning:
  - fast api backend for llm chat, not sure what else is needed since mcp handles it
  - langchain for chain of thought and agentic execution loop (search, summarize results, etc)
