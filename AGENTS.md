# AGENTS.md

## Project Overview

Personal desktop AI toolkit for local chat backed by Ollama, with a planned LangGraph search workflow. The repo pairs a Python 3.13 / FastAPI backend (`backend/`, managed with `uv`) with an Electron + Vite + React 19 + TypeScript desktop app (`app/`, managed with `npm`).

## Commands

Run Python commands from the repository root and Node commands from `app/` (or with `npm --prefix app`).

- **Start full desktop stack (Windows):** `.\start.ps1` (runs `uv sync`, launches `electron-vite dev`; requires `npm --prefix app install` first).
- **Backend install / dev server:**
  - `uv sync`
  - `uv run uvicorn backend.main:app --reload` (binds `127.0.0.1:8000`; `GET /health`, `POST /api/v1/chat`)
- **Frontend install / dev / build / typecheck:**
  - `npm --prefix app install`
  - `npm --prefix app run dev` (`electron-vite dev`)
  - `npm --prefix app run build` (`electron-vite build`)
  - `npm --prefix app run typecheck` (`tsc --noEmit`)
  - `npm --prefix app start` (`electron-vite preview`)
- **Tests, linting & runtime verification:** No automated test suite or linter is configured yet (`backend/agent/langgraph/test.ipynb` is a scratch notebook). Verify static changes with `npm --prefix app run typecheck`, `npm --prefix app run build`, and `uv run python -c "import backend.main"`. Verify all runtime and UI behavior automatically via tests, scripts, or app/UI drivers (including launching and smoke-testing `.\start.ps1`, FastAPI `/health`, and both app-owned and external Ollama states)—never defer checks as manual verification unless a hard environment boundary blocks execution, in which case report the exact blocker.

## Key Paths

- `backend/main.py`, `backend/config.py` — FastAPI app entry point (`/health` and routers) and shared `.env` settings (`OLLAMA_BASE_URL`, `OLLAMA_MODEL`).
- `backend/agent/chat.py`, `backend/agent/schemas.py` — `POST /api/v1/chat` endpoint, Ollama call, and Pydantic schemas.
- `backend/agent/langgraph/` — LangGraph workflow stubs (`state.py`, `nodes.py`, `tools.py`, `graph.py`).
- `app/src/main/` — Electron main process: window setup (`index.ts`), FastAPI lifecycle (`backend-service.ts`), Ollama lifecycle (`ollama-service.ts`), and IPC handlers (`ipc.ts`).
- `app/src/preload/index.ts` — Context-isolated `window.agentApi` bridge (bundled as `.cjs` in `app/electron.vite.config.ts` because `app/` is ESM).
- `app/src/shared/types.ts` — Shared TypeScript transport types used across main, preload, and renderer.
- `app/src/renderer/src/` — React UI (`App.tsx`, `features/chat/ChatScreen.tsx`, `features/chat/useChat.ts`, `components/`, `styles/tokens.css`, `styles/global.css`, colocated `*.module.css`).
- `PLAN.md`, `TECH_DEBT.md`, `_agentic_engineering/` — Roadmap for LangGraph integration, tracked structural debt, and architecture/decision docs ([ARCHITECTURE.md](_agentic_engineering/ARCHITECTURE.md), [CODEBASE.md](_agentic_engineering/CODEBASE.md), [DECISIONS.md](_agentic_engineering/DECISIONS.md)).

## Repo-Specific Conventions & Gotchas

- **Layer boundaries:** The renderer runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`, calling only named methods on `window.agentApi`. Keep transport types solely in `app/src/shared/types.ts`, and keep the FastAPI backend usable without Electron.
- **Process lifecycle:** Electron automatically starts and stops FastAPI on `127.0.0.1:8000` (preferring `.venv`, falling back to `uv`). The UI switch manages Ollama on `127.0.0.1:11434` only when Electron spawned it (`managed: true`, stopped on app quit); externally started Ollama instances appear as available and read-only.
- **Environment variables:** Local config lives in `.env` (gitignored; template in `.env.example`) for `OLLAMA_BASE_URL` and `OLLAMA_MODEL`. `backend/config.py` reads these at import time, so `.env` changes require restarting FastAPI. Electron also honors an optional `OLLAMA_EXECUTABLE` override in `app/src/main/ollama-service.ts`.
- **Feature placement:** Put each new backend capability in its own FastAPI router rather than growing `backend/agent/chat.py`, and keep LangGraph logic in `backend/agent/langgraph/` with external API calls in `tools.py`. Put each new frontend screen in its own folder under `app/src/renderer/src/features/` rather than expanding `ChatScreen.tsx`.
- **Styling:** Keep shared CSS variables in `app/src/renderer/src/styles/tokens.css` and component/feature styles in matching `*.module.css` files.
- **Scope & docs:** Avoid adding navigation, persistence, or speculative abstractions for unbuilt features. Update `_agentic_engineering/` docs in the same change when modifying API contracts, layer boundaries, or accepted decisions. (Some details in `_agentic_engineering/CODEBASE.md` lag behind recent changes; verify against the source files.)
