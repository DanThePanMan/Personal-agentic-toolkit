export type MessageRole = "user" | "assistant";

export type ConversationSummary = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
};

export type ChatMessage = {
  id: number;
  role: MessageRole;
  content: string;
  thinking?: string;
  model?: string | null;
  token_count?: number | null;
  created_at: string;
};

export type CompactionRecord = {
  id: number;
  summary: string;
  through_message_id: number;
  created_at: string;
};

export type ConversationDetail = ConversationSummary & {
  messages: ChatMessage[];
  compactions: CompactionRecord[];
};

export type SendMessageResult = {
  conversation_id: string;
  title: string;
  user_message: ChatMessage;
  assistant_message: ChatMessage;
  model: string;
  compaction?: CompactionRecord | null;
  warning?: string | null;
};

export type ChatStreamEvent =
  | { type: "thinking"; delta: string }
  | { type: "content"; delta: string };

export type ServiceStatus = {
  state: "starting" | "available" | "stopped" | "unavailable";
  managed?: boolean;
  detail?: string;
};

export type AgentApi = {
  getOllamaStatus: () => Promise<ServiceStatus>;
  startOllama: () => Promise<ServiceStatus>;
  stopOllama: () => Promise<ServiceStatus>;
  showAppMenu: (name: "file" | "edit" | "view" | "help") => void;
  listConversations: () => Promise<ConversationSummary[]>;
  createConversation: (title?: string) => Promise<ConversationSummary>;
  getConversation: (id: string) => Promise<ConversationDetail>;
  renameConversation: (id: string, title: string) => Promise<ConversationSummary>;
  deleteConversation: (id: string) => Promise<void>;
  sendMessage: (id: string, message: string, think?: boolean) => Promise<SendMessageResult>;
  streamMessage: (id: string, message: string, think?: boolean) => Promise<SendMessageResult>;
  onChatStream: (listener: (event: ChatStreamEvent) => void) => () => void;
  compactConversation: (id: string) => Promise<CompactionRecord>;
};
