import { BrowserWindow, dialog, ipcMain, Menu } from "electron";

import { localApiUrl } from "./backend-service";
import { getOllamaStatus, startOllama, stopOllama } from "./ollama-service";
import type {
  ChatStreamEvent,
  CompactionRecord,
  ConversationDetail,
  ConversationSummary,
  SendMessageResult,
} from "../shared/types";

const appMenus = {
  file: Menu.buildFromTemplate([{ label: "Close window", role: "close" }]),
  edit: Menu.buildFromTemplate([
    { role: "undo" },
    { role: "redo" },
    { type: "separator" },
    { role: "cut" },
    { role: "copy" },
    { role: "paste" },
    { role: "selectAll" },
  ]),
  view: Menu.buildFromTemplate([
    { role: "reload" },
    { role: "forceReload" },
    { role: "toggleDevTools" },
    { type: "separator" },
    { role: "resetZoom" },
    { role: "zoomIn" },
    { role: "zoomOut" },
    { type: "separator" },
    { role: "togglefullscreen" },
  ]),
  help: Menu.buildFromTemplate([
    {
      label: "About Personal Agentic Toolkit",
      click: (_item, window) => {
        if (!window) {
          return;
        }
        void dialog.showMessageBox(window, {
          title: "Personal Agentic Toolkit",
          message: "Personal Agentic Toolkit",
          detail: "A local desktop chat surface for your Ollama agent.",
        });
      },
    },
  ]),
} as const;

type AppMenuName = keyof typeof appMenus;

async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown; timeoutMs?: number; fallbackError: string },
): Promise<T> {
  const response = await fetch(`${localApiUrl}${path}`, {
    method: options.method ?? "GET",
    headers: options.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
  });

  if (!response.ok) {
    let detail: string | undefined;
    if (response.headers.get("content-type")?.includes("application/json")) {
      try {
        const payload = (await response.json()) as { detail?: string };
        if (typeof payload.detail === "string" && payload.detail.trim()) {
          detail = payload.detail;
        }
      } catch {
        detail = undefined;
      }
    }
    throw new Error(detail ?? options.fallbackError);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

ipcMain.handle("agent:get-ollama-status", () => getOllamaStatus());
ipcMain.handle("agent:start-ollama", () => startOllama());
ipcMain.handle("agent:stop-ollama", () => stopOllama());
ipcMain.on("agent:show-app-menu", (event, name: AppMenuName) => {
  const menu = appMenus[name];
  const window = BrowserWindow.fromWebContents(event.sender);
  if (menu && window) {
    menu.popup({ window });
  }
});

ipcMain.handle("agent:list-conversations", () =>
  apiRequest<ConversationSummary[]>("/api/v1/conversations", {
    fallbackError: "Could not load conversations.",
  }),
);

ipcMain.handle("agent:create-conversation", (_event, title?: string) =>
  apiRequest<ConversationSummary>("/api/v1/conversations", {
    method: "POST",
    body: title ? { title } : {},
    fallbackError: "Could not create a conversation.",
  }),
);

ipcMain.handle("agent:get-conversation", (_event, id: string) =>
  apiRequest<ConversationDetail>(`/api/v1/conversations/${encodeURIComponent(id)}`, {
    fallbackError: "Could not load the conversation.",
  }),
);

ipcMain.handle("agent:rename-conversation", (_event, id: string, title: string) =>
  apiRequest<ConversationSummary>(`/api/v1/conversations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: { title },
    fallbackError: "Could not rename the conversation.",
  }),
);

ipcMain.handle("agent:delete-conversation", (_event, id: string) =>
  apiRequest<void>(`/api/v1/conversations/${encodeURIComponent(id)}`, {
    method: "DELETE",
    fallbackError: "Could not delete the conversation.",
  }),
);

ipcMain.handle("agent:send-message", (_event, id: string, message: string, think = false) =>
  apiRequest<SendMessageResult>(`/api/v1/conversations/${encodeURIComponent(id)}/messages`, {
    method: "POST",
    body: { message, think },
    timeoutMs: 180_000,
    fallbackError:
      "The local agent could not answer. Check that Ollama is running and the configured model is installed.",
  }),
);

type ServerStreamEvent =
  | ChatStreamEvent
  | { type: "done"; result: SendMessageResult }
  | { type: "error"; detail: string };

ipcMain.handle(
  "agent:stream-message",
  async (event, id: string, message: string, think = false): Promise<SendMessageResult> => {
    const response = await fetch(
      `${localApiUrl}/api/v1/conversations/${encodeURIComponent(id)}/messages/stream`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, think }),
        signal: AbortSignal.timeout(180_000),
      },
    );

    if (!response.ok || !response.body) {
      throw new Error(
        "The local agent could not answer. Check that Ollama is running and the configured model is installed.",
      );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let doneResult: SendMessageResult | null = null;

    function handleLine(line: string) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) {
        return;
      }
      const payload = JSON.parse(trimmed.slice(5).trim()) as ServerStreamEvent;
      if (payload.type === "done") {
        doneResult = payload.result;
        return;
      }
      if (payload.type === "error") {
        throw new Error(payload.detail);
      }
      if (!event.sender.isDestroyed()) {
        event.sender.send("agent:chat-stream", payload);
      }
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        handleLine(line);
      }
    }

    if (buffer.trim()) {
      for (const line of buffer.split("\n")) {
        handleLine(line);
      }
    }

    if (!doneResult) {
      throw new Error("The response ended unexpectedly.");
    }
    return doneResult;
  },
);

ipcMain.handle("agent:compact-conversation", (_event, id: string) =>
  apiRequest<CompactionRecord>(`/api/v1/conversations/${encodeURIComponent(id)}/compact`, {
    method: "POST",
    timeoutMs: 120_000,
    fallbackError: "Could not compact the conversation.",
  }),
);
