export const AGENT_IDS = ["codex", "claude"] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export type AgentModel = { id: string; label: string; isDefault: boolean };

export type AgentState =
  | { kind: "ready"; version: string; models: AgentModel[] }
  | { kind: "missing" }
  | { kind: "signed-out"; version: string }
  | { kind: "broken"; message: string };

export type AgentInput = { text: string; images: string[]; documents: string[] };

export type AgentTurn = {
  agent: AgentId;
  turnId: string;
  sessionId: string | undefined;
  model: string | undefined;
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
  connect(agent: AgentId, step: SetupStep): Promise<void>;
};

export type ChatAppsApi = {
  list(): Promise<AgentId[]>;
  add(agent: AgentId): Promise<void>;
  remove(agent: AgentId): Promise<void>;
};
