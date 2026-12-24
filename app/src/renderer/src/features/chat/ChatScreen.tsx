import { Children, Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import type { CompactionRecord, ServiceStatus } from "../../../../shared/types";
import { Composer } from "../../components/Composer";
import { ServiceControl } from "../../components/ServiceControl";
import styles from "./ChatScreen.module.css";
import { ConversationSidebar } from "./ConversationSidebar";
import { useChat } from "./useChat";

const initialStatus: ServiceStatus = { state: "starting", detail: "Starting local API" };

function fadeStreamingChildren(children: ReactNode): ReactNode {
  return Children.map(children, (child, childIndex) => {
    if (typeof child !== "string") {
      return child;
    }
    return child.split(/(\s+)/).map((part, partIndex) =>
      part ? (
        <span key={`${childIndex}-${partIndex}`} className={styles.streamToken}>
          {part}
        </span>
      ) : null,
    );
  });
}

const streamingMarkdownComponents: Components = {
  p: ({ children }) => <p>{fadeStreamingChildren(children)}</p>,
  li: ({ children }) => <li>{fadeStreamingChildren(children)}</li>,
  h1: ({ children }) => <h1>{fadeStreamingChildren(children)}</h1>,
  h2: ({ children }) => <h2>{fadeStreamingChildren(children)}</h2>,
  h3: ({ children }) => <h3>{fadeStreamingChildren(children)}</h3>,
  strong: ({ children }) => <strong>{fadeStreamingChildren(children)}</strong>,
  em: ({ children }) => <em>{fadeStreamingChildren(children)}</em>,
};

export function ChatScreen() {
  const [status, setStatus] = useState<ServiceStatus>(initialStatus);
  const [isManagingService, setIsManagingService] = useState(false);
  const [expandedCompactions, setExpandedCompactions] = useState<Record<number, boolean>>({});
  const [expandedThinking, setExpandedThinking] = useState<Record<number, boolean>>({});
  const messageListRef = useRef<HTMLDivElement>(null);
  const latestTurnRef = useRef<HTMLDivElement>(null);
  const lastScrolledUserKeyRef = useRef<string | number | null>(null);
  const followStreamRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollRef = useRef(false);

  const {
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
  } = useChat({ ollamaAvailable: status.state === "available" });

  useEffect(() => {
    const refreshStatus = () => {
      void window.agentApi.getOllamaStatus().then(setStatus).catch(() => {
        setStatus({ state: "unavailable", detail: "Could not check Ollama." });
      });
    };

    refreshStatus();
    const interval = window.setInterval(refreshStatus, 3_000);
    return () => window.clearInterval(interval);
  }, []);

  const latestUserIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "user") {
        return i;
      }
    }
    return -1;
  }, [messages]);

  const latestUserKey =
    latestUserIndex >= 0
      ? (messages[latestUserIndex].clientKey ?? messages[latestUserIndex].id)
      : null;

  useEffect(() => {
    if (!isSending || latestUserKey === null || latestUserIndex <= 0) {
      return;
    }
    if (lastScrolledUserKeyRef.current === latestUserKey) {
      return;
    }
    const turn = latestTurnRef.current;
    if (!turn) {
      return;
    }

    lastScrolledUserKeyRef.current = latestUserKey;
    followStreamRef.current = true;
    const frame = window.requestAnimationFrame(() => {
      programmaticScrollRef.current = true;
      turn.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isSending, latestUserKey, latestUserIndex]);

  useEffect(() => {
    if (streamingMessageId === null || !followStreamRef.current) {
      return;
    }
    const list = messageListRef.current;
    if (!list) {
      return;
    }

    let frame = 0;
    const followBottom = () => {
      if (!followStreamRef.current) {
        return;
      }
      const target = list.scrollHeight - list.clientHeight;
      const diff = target - list.scrollTop;
      if (diff <= 1) {
        return;
      }
      programmaticScrollRef.current = true;
      list.scrollTop += Math.max(1, diff * 0.2);
      lastScrollTopRef.current = list.scrollTop;
      frame = window.requestAnimationFrame(followBottom);
    };

    frame = window.requestAnimationFrame(followBottom);
    return () => window.cancelAnimationFrame(frame);
  }, [messages, streamingMessageId]);

  useEffect(() => {
    setExpandedCompactions({});
    setExpandedThinking({});
    lastScrolledUserKeyRef.current = null;
    followStreamRef.current = true;
    lastScrollTopRef.current = 0;
    const frame = window.requestAnimationFrame(() => {
      const list = messageListRef.current;
      if (list) {
        programmaticScrollRef.current = true;
        list.scrollTop = list.scrollHeight;
        lastScrollTopRef.current = list.scrollTop;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeConversationId]);

  function handleMessageListScroll() {
    const list = messageListRef.current;
    if (!list) {
      return;
    }
    if (programmaticScrollRef.current) {
      programmaticScrollRef.current = false;
      lastScrollTopRef.current = list.scrollTop;
      return;
    }

    const currentTop = list.scrollTop;
    const distanceFromBottom = list.scrollHeight - currentTop - list.clientHeight;
    if (currentTop < lastScrollTopRef.current) {
      followStreamRef.current = false;
    } else if (distanceFromBottom <= 16) {
      followStreamRef.current = true;
    }
    lastScrollTopRef.current = currentTop;
  }

  const compactionsByMessageId = useMemo(() => {
    const map = new Map<number, CompactionRecord>();
    for (const item of compactions) {
      map.set(item.through_message_id, item);
    }
    return map;
  }, [compactions]);

  async function manageService(action: "start" | "stop") {
    setIsManagingService(true);
    clearError();
    try {
      const nextStatus = action === "start" ? await window.agentApi.startOllama() : await window.agentApi.stopOllama();
      setStatus(nextStatus);
    } catch {
      setStatus({ state: "unavailable", detail: "Could not change the Ollama state." });
    } finally {
      setIsManagingService(false);
    }
  }

  function toggleCompactionSummary(compactionId: number) {
    setExpandedCompactions((current) => ({
      ...current,
      [compactionId]: !current[compactionId],
    }));
  }

  function toggleThinkingBlock(messageId: number, currentlyOpen: boolean) {
    setExpandedThinking((current) => ({
      ...current,
      [messageId]: !currentlyOpen,
    }));
  }

  const hasMessages = messages.length > 0;
  const composerDisabled = isSending || isCompacting;

  const leftComposerControls = (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={thinkEnabled}
        className={`${styles.barButton} ${thinkEnabled ? styles.barButtonActive : ""}`}
        onClick={toggleThink}
        title={thinkEnabled ? "Reasoning on" : "Reasoning off"}
      >
        <span className={`${styles.thinkDot} ${thinkEnabled ? styles.thinkDotActive : ""}`} aria-hidden="true" />
        <span>Think</span>
      </button>

      {hasMessages ? (
        <button
          type="button"
          className={styles.barButton}
          disabled={!canCompact}
          onClick={() => void compactConversation()}
          title={
            canCompact
              ? "Summarize earlier turns to free context"
              : "Needs more than 2 uncompacted messages with Ollama running"
          }
        >
          {isCompacting ? "Compacting…" : "Compact"}
        </button>
      ) : null}
    </>
  );

  const rightComposerControls = (
    <div className={styles.modelControls} role="radiogroup" aria-label="Model source">
      <button
        type="button"
        role="radio"
        aria-checked={modelMode === "local"}
        className={`${styles.modelChoice} ${modelMode === "local" ? styles.selectedModelChoice : ""}`}
        onClick={() => selectModelMode("local")}
      >
        Local
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={modelMode === "remote"}
        className={`${styles.modelChoice} ${modelMode === "remote" ? styles.selectedModelChoice : ""}`}
        onClick={() => selectModelMode("remote")}
      >
        Remote
      </button>
    </div>
  );

  function renderMessage(message: (typeof messages)[number]) {
    const messageKey = message.clientKey ?? message.id;
    const compaction = compactionsByMessageId.get(message.id);
    const isExpanded = compaction ? Boolean(expandedCompactions[compaction.id]) : false;
    const isActivelyReasoning =
      message.id === streamingMessageId && Boolean(message.thinking) && !message.content;
    const thinkingOpen = expandedThinking[message.id] ?? isActivelyReasoning;

    return (
      <Fragment key={messageKey}>
        <article
          className={`${styles.message} ${
            message.role === "user" ? styles.userMessage : styles.assistantMessage
          }`}
        >
          {message.role === "assistant" ? (
            <>
              {message.thinking ? (
                <div className={styles.thinkingBlock}>
                  <button
                    type="button"
                    className={styles.thinkingToggle}
                    aria-expanded={thinkingOpen}
                    onClick={() => toggleThinkingBlock(message.id, thinkingOpen)}
                  >
                    <span className={isActivelyReasoning ? styles.thinkingLabel : undefined}>
                      {isActivelyReasoning ? "Thinking" : "Thought process"}
                    </span>
                    <span className={styles.thinkingChevron} aria-hidden="true">
                      {thinkingOpen ? "▾" : "▸"}
                    </span>
                  </button>
                  {thinkingOpen ? (
                    <div className={styles.thinkingContent}>{message.thinking}</div>
                  ) : null}
                </div>
              ) : null}
              {message.content ? (
                <div className={styles.markdownMessage}>
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={
                      message.id === streamingMessageId
                        ? streamingMarkdownComponents
                        : undefined
                    }
                  >
                    {message.content}
                  </ReactMarkdown>
                </div>
              ) : null}
            </>
          ) : (
            <p>{message.content}</p>
          )}
        </article>

        {compaction ? (
          <div className={styles.compactionBlock}>
            <button
              type="button"
              className={styles.compactionDivider}
              aria-expanded={isExpanded}
              onClick={() => toggleCompactionSummary(compaction.id)}
            >
              <span>{isExpanded ? "Hide compacted summary" : "Compacted"}</span>
            </button>
            {isExpanded ? (
              <div className={styles.compactionSummary}>{compaction.summary}</div>
            ) : null}
          </div>
        ) : null}
      </Fragment>
    );
  }

  const earlierMessages = latestUserIndex > 0 ? messages.slice(0, latestUserIndex) : [];
  const latestTurnMessages = latestUserIndex >= 0 ? messages.slice(latestUserIndex) : messages;

  return (
    <main className={`${styles.screen} ${hasMessages ? styles.active : styles.empty}${isOpeningConversation ? ` ${styles.opening}` : ""}`}>
      <header className={styles.topbar}>
        <div className={styles.topbarLeft}>
          <button
            type="button"
            className={`${styles.sidebarToggle} ${isSidebarOpen ? styles.sidebarToggleActive : ""}`}
            aria-expanded={isSidebarOpen}
            aria-label={isSidebarOpen ? "Hide conversations" : "Show conversations"}
            title={isSidebarOpen ? "Hide conversations" : "Show conversations"}
            onClick={toggleSidebar}
          >
            ☰
          </button>
          <nav className={styles.appMenu} aria-label="Application menu">
            <button type="button" onClick={() => window.agentApi.showAppMenu("file")}>File</button>
            <button type="button" onClick={() => window.agentApi.showAppMenu("edit")}>Edit</button>
            <button type="button" onClick={() => window.agentApi.showAppMenu("view")}>View</button>
            <button type="button" onClick={() => window.agentApi.showAppMenu("help")}>Help</button>
          </nav>
        </div>
        <ServiceControl
          status={status}
          disabled={isManagingService}
          onStart={() => void manageService("start")}
          onStop={() => void manageService("stop")}
        />
      </header>

      <div className={`${styles.surface} ${isSidebarOpen ? styles.surfaceWithSidebar : ""}`}>
        {isSidebarOpen ? (
          <ConversationSidebar
            conversations={conversations}
            activeConversationId={activeConversationId}
            disabled={isSending || isCompacting}
            onNewChat={startNewChat}
            onSelect={(id) => void selectConversation(id)}
            onRename={renameConversation}
            onDelete={deleteConversation}
          />
        ) : null}

        <div className={styles.mainPane}>
          {hasMessages ? (
            <section className={styles.conversation} aria-label="Conversation">
              <div
                ref={messageListRef}
                className={styles.messageList}
                onScroll={handleMessageListScroll}
              >
                {earlierMessages.map(renderMessage)}
                <div ref={latestTurnRef} className={styles.latestTurn}>
                  {latestTurnMessages.map(renderMessage)}
                  {(isSending && streamingMessageId === null) || isCompacting ? (
                    <p className={styles.replying} role="status" aria-live="polite">
                      <span className={styles.thinkingLabel}>
                        {isCompacting ? "Compacting conversation" : "Thinking"}
                      </span>
                    </p>
                  ) : null}
                </div>
              </div>
              {error ? <p className={styles.error}>{error}</p> : null}
              {warning ? <p className={styles.warning}>{warning}</p> : null}
              <Composer
                value={draft}
                disabled={composerDisabled}
                onChange={setDraft}
                onSubmit={() => {
                  followStreamRef.current = true;
                  void sendMessage();
                }}
                leftControls={leftComposerControls}
                rightControls={rightComposerControls}
              />
            </section>
          ) : (
            <section className={styles.welcome} aria-label="Start a conversation">
              <h1>How can I help you today?</h1>
              {error ? <p className={styles.error}>{error}</p> : null}
              <Composer
                value={draft}
                disabled={composerDisabled}
                onChange={setDraft}
                onSubmit={() => {
                  followStreamRef.current = true;
                  void sendMessage();
                }}
                leftControls={leftComposerControls}
                rightControls={rightComposerControls}
              />
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
