import { AgentRow } from "../setup/AgentSetup";
import { useChat } from "./state";

export function AgentNotice() {
  const agent = useChat((state) => state.conversation.agent);
  const state = useChat((current) => current.agents[agent]);
  if (!state || state.kind === "ready") return null;
  return (
    <ul className="rounded-xl bg-waiting-subtle">
      <AgentRow key={agent} agent={agent} />
    </ul>
  );
}
