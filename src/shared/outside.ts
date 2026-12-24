import type { ChatAppId, ZipAppId } from "./agent";
import type { AgentEdit } from "./chat";

export type OutsideQuestion = { id: string; agent: ChatAppId; message: string; detail: string };

export type OutsideWork = { id: string; agent: ChatAppId; folder: string | null; stopped: boolean };

export type Did = "saved" | "updated" | "closed";

export type OutsideResult = { id: string; agent: ChatAppId } & ({ edit: AgentEdit } | { did: Did; names: string[] });

export type OutsideState = { questions: OutsideQuestion[]; work: OutsideWork[]; results: OutsideResult[] };

export const NOTHING_OUTSIDE: OutsideState = { questions: [], work: [], results: [] };

export type ChatAppState = { agent: ChatAppId; setup: "none" | "connected" | "outdated" | "by-hand" | "left"; asks: boolean };

export const OUTSIDE_PICTURES = "00000000-0000-4000-8000-000000000001";

export type ChatAppsApi = {
  list(): Promise<ChatAppState[]>;
  connect(agent: ChatAppId): Promise<ChatAppState[]>;
  disconnect(agent: ChatAppId): Promise<ChatAppState[]>;
  setAsks(agent: ChatAppId, asks: boolean): Promise<ChatAppState[]>;
  saveZip(agent: ZipAppId): Promise<ChatAppState[]>;
  getState(): Promise<OutsideState>;
  onState(listener: (state: OutsideState) => void): () => void;
  answer(question: string, allowed: boolean): void;
  stop(session: string): void;
  resume(session: string): void;
  dismiss(id: string): void;
};
