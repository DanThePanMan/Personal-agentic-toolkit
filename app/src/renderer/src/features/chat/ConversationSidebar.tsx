import { useState } from "react";

import type { ConversationSummary } from "../../../../shared/types";
import styles from "./ConversationSidebar.module.css";

type ConversationSidebarProps = {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  disabled: boolean;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
};

export function ConversationSidebar({
  conversations,
  activeConversationId,
  disabled,
  onNewChat,
  onSelect,
  onRename,
  onDelete,
}: ConversationSidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  function startRename(item: ConversationSummary) {
    setConfirmDeleteId(null);
    setEditingId(item.id);
    setEditingTitle(item.title);
  }

  async function commitRename(id: string) {
    const trimmed = editingTitle.trim();
    setEditingId(null);
    if (trimmed) {
      await onRename(id, trimmed);
    }
  }

  return (
    <aside className={styles.sidebar} aria-label="Conversations">
      <div className={styles.header}>
        <button
          type="button"
          className={styles.newChatButton}
          disabled={disabled}
          onClick={onNewChat}
        >
          + New chat
        </button>
      </div>

      <div className={styles.list}>
        {conversations.length === 0 ? (
          <p className={styles.empty}>No saved conversations yet.</p>
        ) : (
          conversations.map((item) => {
            const isActive = item.id === activeConversationId;
            const isEditing = editingId === item.id;
            const isConfirmingDelete = confirmDeleteId === item.id;

            return (
              <div
                key={item.id}
                className={`${styles.item} ${isActive ? styles.activeItem : ""}`}
              >
                {isEditing ? (
                  <input
                    className={styles.renameInput}
                    value={editingTitle}
                    autoFocus
                    maxLength={120}
                    aria-label="Conversation title"
                    onChange={(event) => setEditingTitle(event.target.value)}
                    onBlur={() => void commitRename(item.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void commitRename(item.id);
                      } else if (event.key === "Escape") {
                        setEditingId(null);
                      }
                    }}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      className={styles.selectButton}
                      disabled={disabled}
                      onClick={() => onSelect(item.id)}
                      onDoubleClick={() => startRename(item)}
                      title={item.title}
                    >
                      <span className={styles.title}>{item.title}</span>
                    </button>

                    <div className={styles.actions}>
                      {isConfirmingDelete ? (
                        <>
                          <button
                            type="button"
                            className={styles.confirmDeleteButton}
                            disabled={disabled}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void onDelete(item.id);
                            }}
                          >
                            Delete?
                          </button>
                          <button
                            type="button"
                            className={styles.actionButton}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={styles.actionButton}
                            disabled={disabled}
                            aria-label={`Rename ${item.title}`}
                            title="Rename"
                            onClick={() => startRename(item)}
                          >
                            ✎
                          </button>
                          <button
                            type="button"
                            className={styles.actionButton}
                            disabled={disabled}
                            aria-label={`Delete ${item.title}`}
                            title="Delete"
                            onClick={() => setConfirmDeleteId(item.id)}
                          >
                            ×
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
