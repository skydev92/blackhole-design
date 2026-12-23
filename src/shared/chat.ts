import type { AgentEvent, AgentId, FailureReason } from "./agent";
import type { Area, LayerId, NamedLayers, Subject } from "./editor";

export type Attachment = {
  id: string;
  name: string;
  kind: "image" | "pdf" | "text";
  file: string;
  agentFiles: string[];
};

export const MAX_FILE_BYTES = 200 * 1024 * 1024;

export type MessageContext = {
  kind: Subject["kind"];
  label: string;
  detail: string;
  file?: string | undefined;
  surroundings?: string | undefined;
  summary: string;
  documentKey: string;
  documentName: string;
  page: LayerId;
  layers: LayerId[];
  identity: string;
  area: Area | null;
};

export type ContextRequest = MessageContext | (Pick<MessageContext, "documentKey" | "documentName" | "area"> & { position: unknown });

export type UserMessage = {
  role: "user";
  id: string;
  text: string;
  attachments: Attachment[];
  context?: MessageContext | null | undefined;
};

export type AgentEdit = {
  documentKey: string;
  documentName: string;
  before: number;
  after: number;
  mixed: boolean;
  pictures: { before: string | null; after: string } | null;
  added: NamedLayers;
  changed: NamedLayers;
  removed: NamedLayers;
  shown: LayerId[];
};

export type AgentPart =
  | { type: "text"; id: string; text: string; lost?: boolean }
  | { type: "step"; id: string; tool: string; input: unknown; status: "running" | "done" | "failed" }
  | { type: "image"; id: string; file: string; placed?: boolean }
  | { type: "edit"; id: string; edit: AgentEdit }
  | { type: "offer"; id: string; request: string };

export type TurnStatus =
  { kind: "running" } | { kind: "completed" } | { kind: "stopped" } | { kind: "failed"; reason: FailureReason; message: string };

export type AgentMessage = { role: "agent"; id: string; agent: AgentId; parts: AgentPart[]; status: TurnStatus; accepted?: boolean };

export type Message = UserMessage | AgentMessage;

export type AgentSession = { id: string; seen: number };

export type Project = { path: string; name: string };

export type Conversation = {
  id: string;
  title: string;
  updatedAt: number;
  agent: AgentId;
  models: Partial<Record<AgentId, string>>;
  sessions: Partial<Record<AgentId, AgentSession>>;
  project?: Project | undefined;
  messages: Message[];
};

export type ConversationSummary = Pick<Conversation, "id" | "title" | "updatedAt">;

export type ChatTurn = {
  turnId: string;
  conversationId: string;
  agent: AgentId;
  model: string | undefined;
  sessionId: string | undefined;
  earlier: string;
  text: string;
  attachments: Attachment[];
  unsent: string[];
  context: MessageContext | null | undefined;
  project: Project | undefined;
};

export type ChatEvent =
  | AgentEvent
  | { type: "edit"; edit: AgentEdit }
  | { type: "lost"; imageId: string; text: string }
  | { type: "offer"; request: string }
  | { type: "placed"; imageId: string };

export type ChatApi = {
  list(): Promise<ConversationSummary[]>;
  load(id: string): Promise<Conversation | null>;
  save(conversation: Conversation): Promise<void>;
  remove(id: string): Promise<void>;
  attach(conversationId: string, name: string, bytes: Uint8Array, pdfPages: Uint8Array[]): Promise<Attachment>;
  discard(conversationId: string, attachment: Attachment): Promise<void>;
  captureContext(conversationId: string, about: ContextRequest): Promise<MessageContext>;
  cancelCapture(): void;
  chooseProject(): Promise<Project | null>;
  showContext(context: MessageContext): Promise<void>;
  send(turn: ChatTurn): void;
  saveImage(conversationId: string, file: string): Promise<void>;
  addImage(conversationId: string, file: string): Promise<void>;
  onAsk(listener: () => void): () => void;
  onFocus(listener: () => void): () => void;
  stop(turnId: string): void;
  onEvent(listener: (turnId: string, event: ChatEvent) => void): () => void;
};

export const assetUrl = (conversationId: string, file: string) => `chat-file://local/${conversationId}/${encodeURIComponent(file)}`;
