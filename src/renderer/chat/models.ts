import type { AgentId, AgentState } from "@shared/agent";
import type { Conversation } from "@shared/chat";

export function currentModel(state: AgentState | undefined, chosen: string | undefined) {
  if (state?.kind !== "ready") return undefined;
  return state.models?.find(({ id }) => id === chosen) ?? state.models?.find(({ isDefault }) => isDefault);
}

type Choice = { agents: Partial<Record<AgentId, AgentState>>; conversation: Pick<Conversation, "agent" | "models"> };

export const canReply = ({ agents, conversation: { agent, models } }: Choice) => currentModel(agents[agent], models[agent]) !== undefined;
