import type { AgentState } from "@shared/agent";

export function currentModel(state: AgentState | undefined, chosen: string | undefined) {
  if (state?.kind !== "ready") return undefined;
  return state.models?.find(({ id }) => id === chosen) ?? state.models?.find(({ isDefault }) => isDefault) ?? state.models?.[0];
}
