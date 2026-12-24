export const AGENT_IDS = ["codex", "claude", "cursor", "opencode"] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export const CHAT_APP_IDS = ["codex", "claude", "cursor", "opencode"] as const satisfies readonly AgentId[];
export type ChatAppId = (typeof CHAT_APP_IDS)[number];

export const ZIP_APP_IDS = ["codex", "claude"] as const satisfies readonly ChatAppId[];
export type ZipAppId = (typeof ZIP_APP_IDS)[number];
export type FolderAppId = Exclude<ChatAppId, ZipAppId>;

type About = { name: string; ability: string; note?: string; createsImages: boolean; readsPdf: boolean };

export const AGENTS: Record<AgentId, About> = {
  codex: { name: "Codex", ability: "Edits your design and creates new images", createsImages: true, readsPdf: false },
  claude: { name: "Claude Code", ability: "Edits your design with the editor's tools", createsImages: false, readsPdf: true },
  cursor: { name: "Cursor", ability: "Edits with any model in your Cursor plan", createsImages: false, readsPdf: false },
  opencode: {
    name: "OpenCode",
    ability: "Edits with free models or your provider",
    note: "Some free models learn from your chats.",
    createsImages: false,
    readsPdf: false,
  },
};

export type AgentModel = { id: string; label: string; isDefault: boolean };

export type AgentState =
  | { kind: "ready"; version: string; models: AgentModel[] | undefined }
  | { kind: "missing" }
  | { kind: "signed-out"; version: string }
  | { kind: "broken"; message: string };

export type AgentInput = { text: string; images: string[]; documents: string[] };

export type AgentTurn = {
  agent: AgentId;
  turnId: string;
  sessionId: string | undefined;
  model: string | undefined;
  folder: string;
  input: Promise<AgentInput>;
};

export type FailureReason = "signed-out" | "usage-limit" | "offline" | "session-lost" | "other";

export type AgentEvent =
  | { type: "session"; sessionId: string }
  | { type: "delta"; messageId: string; text: string }
  | { type: "message"; messageId: string; text: string }
  | { type: "step"; stepId: string; tool: string; input: unknown; status: "running" | "done" | "failed" }
  | { type: "image"; imageId: string; path: string }
  | { type: "end"; outcome: "completed" | "stopped" }
  | { type: "end"; outcome: "failed"; reason: FailureReason; message: string };

export type SetupStep = "install" | "sign-in";

export type AgentApi = {
  probe(agent: AgentId): Promise<AgentState>;
  prepare(agent: AgentId): Promise<AgentState | undefined>;
  connect(agent: AgentId, step: SetupStep): Promise<void>;
};
