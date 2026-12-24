import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  ChatMessage,
  ChatStreamEvent,
  CompactionRecord,
  ConversationSummary,
} from "../../../../shared/types";

export type ModelMode = "local" | "remote";

export type UiChatMessage = ChatMessage & {
  clientKey?: string;
};

type UseChatOptions = {
  ollamaAvailable: boolean;
};

export function useChat({ ollamaAvailable }: UseChatOptions) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [compactions, setCompactions] = useState<CompactionRecord[]>([]);
  const [draft, setDraft] = useState("");
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<number | null>(null);
  const [isCompacting, setIsCompacting] = useState(false);
  const [isOpeningConversation, setIsOpeningConversation] = useState(false);
  const [modelMode, setModelMode] = useState<ModelMode>("local");
  const [thinkEnabled, setThinkEnabled] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [warning, setWarning] = useState<string | undefined>();
  const isBusyRef = useRef(false);

  const refreshConversations = useCallback(async () => {
    const list = await window.agentApi.listConversations();
    setConversations(list);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let attempts = 0;

    async function loadInitial() {
      while (!cancelled && attempts < 8) {
        attempts += 1;
        try {
          const list = await window.agentApi.listConversations();
          if (!cancelled) {
            setConversations(list);
          }
          return;
        } catch {
          await new Promise((resolve) => window.setTimeout(resolve, 750));
        }
      }
    }

    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, []);

  const uncompactedCount = useMemo(() => {
    const latestThrough = compactions.length > 0 ? compactions[compactions.length - 1].through_message_id : 0;
    return messages.filter((m) => m.id > latestThrough).length;
  }, [messages, compactions]);

  const canCompact =
    activeConversationId !== null &&
    uncompactedCount > 2 &&
    !isSending &&
    !isCompacting &&
    ollamaAvailable &&
    modelMode === "local";

  function toggleSidebar() {
    setIsSidebarOpen((open) => {
      const next = !open;
      if (next) {
        void refreshConversations().catch(() => {});
      }
      return next;
    });
  }

  function selectModelMode(mode: ModelMode) {
    setModelMode(mode);
    setError(undefined);
  }

  function toggleThink() {
    setThinkEnabled((enabled) => !enabled);
  }

  function clearError() {
    setError(undefined);
    setWarning(undefined);
  }

  function startNewChat() {
    if (isBusyRef.current) {
      return;
    }
    setActiveConversationId(null);
    setMessages([]);
    setCompactions([]);
    setDraft("");
    setError(undefined);
    setWarning(undefined);
  }

  async function selectConversation(id: string) {
    if (isBusyRef.current || id === activeConversationId) {
      return;
    }
    setError(undefined);
    setWarning(undefined);
    try {
      const detail = await window.agentApi.getConversation(id);
      setActiveConversationId(detail.id);
      setMessages(detail.messages);
      setCompactions(detail.compactions);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not load conversation.");
    }
  }

  async function renameConversation(id: string, title: string) {
    const trimmed = title.trim();
    if (!trimmed) {
      return;
    }
    try {
      const updated = await window.agentApi.renameConversation(id, trimmed);
      setConversations((current) =>
        current.map((item) => (item.id === id ? updated : item)),
      );
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not rename conversation.");
    }
  }

  async function deleteConversation(id: string) {
    if (isBusyRef.current) {
      return;
    }
    try {
      await window.agentApi.deleteConversation(id);
      setConversations((current) => current.filter((item) => item.id !== id));
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([]);
        setCompactions([]);
        setWarning(undefined);
      }
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not delete conversation.");
    }
  }

  async function compactConversation() {
    if (!activeConversationId || isBusyRef.current) {
      return;
    }
    if (!ollamaAvailable) {
      setError("Turn on Ollama before compacting.");
      return;
    }

    isBusyRef.current = true;
    setIsCompacting(true);
    setError(undefined);
    setWarning(undefined);
    try {
      const record = await window.agentApi.compactConversation(activeConversationId);
      setCompactions((current) => [...current, record]);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not compact conversation.");
    } finally {
      isBusyRef.current = false;
      setIsCompacting(false);
    }
  }

  async function sendMessage() {
    const content = draft.trim();
    if (!content || isBusyRef.current) {
      return;
    }

    if (modelMode === "remote") {
      setError("Remote models are not available yet.");
      return;
    }

    if (!ollamaAvailable) {
      setError("Turn on Ollama before sending a message.");
      return;
    }

    const wasEmpty = messages.length === 0;
    const optimisticUserId = -Date.now();
    const streamingAssistantId = optimisticUserId - 1;
    const userClientKey = `u-${optimisticUserId}`;
    const assistantClientKey = `a-${streamingAssistantId}`;
    const optimisticUserMessage: UiChatMessage = {
      id: optimisticUserId,
      clientKey: userClientKey,
      role: "user",
      content,
      created_at: new Date().toISOString(),
    };

    isBusyRef.current = true;
    setDraft("");
    setError(undefined);
    setWarning(undefined);
    setIsSending(true);

    if (wasEmpty) {
      setIsOpeningConversation(true);
      await new Promise((resolve) => window.setTimeout(resolve, 160));
    }

    setMessages((current) => [...current, optimisticUserMessage]);
    setIsOpeningConversation(false);

    let targetConversationId = activeConversationId;
    let createdNew = false;
    let streamedThinking = "";
    let pendingThinking = "";
    let pendingContent = "";
    let flushFrame: number | null = null;

    function flushStreamDeltas() {
      flushFrame = null;
      const nextThinking = pendingThinking;
      const nextContent = pendingContent;
      pendingThinking = "";
      pendingContent = "";
      if (!nextThinking && !nextContent) {
        return;
      }

      setStreamingMessageId(streamingAssistantId);
      setMessages((current) => {
        const exists = current.some((m) => m.id === streamingAssistantId);
        if (!exists) {
          return [
            ...current,
            {
              id: streamingAssistantId,
              clientKey: assistantClientKey,
              role: "assistant",
              content: nextContent,
              thinking: nextThinking || undefined,
              created_at: new Date().toISOString(),
            },
          ];
        }
        return current.map((m) =>
          m.id === streamingAssistantId
            ? {
                ...m,
                content: nextContent ? `${m.content}${nextContent}` : m.content,
                thinking: nextThinking ? `${m.thinking ?? ""}${nextThinking}` : m.thinking,
              }
            : m,
        );
      });
    }

    function scheduleFlush() {
      if (flushFrame === null) {
        flushFrame = window.requestAnimationFrame(flushStreamDeltas);
      }
    }

    const unsubscribe = window.agentApi.onChatStream((event: ChatStreamEvent) => {
      if (event.type === "thinking") {
        streamedThinking += event.delta;
        pendingThinking += event.delta;
        scheduleFlush();
      } else if (event.type === "content") {
        pendingContent += event.delta;
        scheduleFlush();
      }
    });

    try {
      if (!targetConversationId) {
        const created = await window.agentApi.createConversation();
        targetConversationId = created.id;
        createdNew = true;
        setActiveConversationId(created.id);
      }

      const result = await window.agentApi.streamMessage(targetConversationId, content, thinkEnabled);

      if (flushFrame !== null) {
        window.cancelAnimationFrame(flushFrame);
        flushFrame = null;
      }
      pendingThinking = "";
      pendingContent = "";
      setStreamingMessageId(null);
      setMessages((current) => [
        ...current.filter((m) => m.id !== optimisticUserId && m.id !== streamingAssistantId),
        {
          ...result.user_message,
          clientKey: userClientKey,
        },
        {
          ...result.assistant_message,
          clientKey: assistantClientKey,
          thinking: streamedThinking || undefined,
        },
      ]);

      if (result.compaction) {
        const newCompaction = result.compaction;
        setCompactions((current) => [...current, newCompaction]);
      }
      if (result.warning) {
        setWarning(result.warning);
      }

      setConversations((current) => {
        const existing = current.find((c) => c.id === result.conversation_id);
        const updatedSummary: ConversationSummary = {
          id: result.conversation_id,
          title: result.title,
          created_at: existing?.created_at ?? result.user_message.created_at,
          updated_at: result.assistant_message.created_at,
        };
        return [updatedSummary, ...current.filter((c) => c.id !== result.conversation_id)];
      });
    } catch (caughtError) {
      setStreamingMessageId(null);
      setMessages((current) =>
        current.filter((m) => m.id !== optimisticUserId && m.id !== streamingAssistantId),
      );
      setDraft(content);
      if (createdNew && targetConversationId) {
        setActiveConversationId(null);
        void window.agentApi.deleteConversation(targetConversationId).catch(() => {});
      }
      setError(caughtError instanceof Error ? caughtError.message : "The local agent could not answer.");
    } finally {
      if (flushFrame !== null) {
        window.cancelAnimationFrame(flushFrame);
      }
      unsubscribe();
      isBusyRef.current = false;
      setStreamingMessageId(null);
      setIsSending(false);
    }
  }

  return {
    conversations,
    activeConversationId,
    messages,
    compactions,
    draft,
    setDraft,
    isSidebarOpen,
    toggleSidebar,
    isSending,
    streamingMessageId,
    isCompacting,
    canCompact,
    isOpeningConversation,
    modelMode,
    selectModelMode,
    thinkEnabled,
    toggleThink,
    error,
    warning,
    clearError,
    startNewChat,
    selectConversation,
    renameConversation,
    deleteConversation,
    compactConversation,
    sendMessage,
  };
}
