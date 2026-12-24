import { contextBridge, ipcRenderer } from "electron";

import type { AgentApi, ChatStreamEvent } from "../shared/types";

const agentApi: AgentApi = {
  getOllamaStatus: () => ipcRenderer.invoke("agent:get-ollama-status"),
  startOllama: () => ipcRenderer.invoke("agent:start-ollama"),
  stopOllama: () => ipcRenderer.invoke("agent:stop-ollama"),
  showAppMenu: (name) => ipcRenderer.send("agent:show-app-menu", name),
  listConversations: () => ipcRenderer.invoke("agent:list-conversations"),
  createConversation: (title) => ipcRenderer.invoke("agent:create-conversation", title),
  getConversation: (id) => ipcRenderer.invoke("agent:get-conversation", id),
  renameConversation: (id, title) => ipcRenderer.invoke("agent:rename-conversation", id, title),
  deleteConversation: (id) => ipcRenderer.invoke("agent:delete-conversation", id),
  sendMessage: (id, message, think) => ipcRenderer.invoke("agent:send-message", id, message, think),
  streamMessage: (id, message, think) => ipcRenderer.invoke("agent:stream-message", id, message, think),
  onChatStream: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: ChatStreamEvent) => {
      listener(payload);
    };
    ipcRenderer.on("agent:chat-stream", handler);
    return () => {
      ipcRenderer.removeListener("agent:chat-stream", handler);
    };
  },
  compactConversation: (id) => ipcRenderer.invoke("agent:compact-conversation", id),
};

contextBridge.exposeInMainWorld("agentApi", agentApi);
