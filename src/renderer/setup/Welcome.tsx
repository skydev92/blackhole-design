import { AGENT_IDS } from "@shared/agent";
import { useChat } from "../chat/state";
import { AgentList } from "./AgentSetup";

export function Welcome({ onDone }: { onDone: () => void }) {
  const ready = useChat(({ agents }) => AGENT_IDS.some((agent) => agents[agent]?.kind === "ready"));
  return (
    <section aria-labelledby="welcome" className="flex min-h-0 flex-1 flex-col justify-center gap-5 overflow-y-auto px-5 py-6">
      <div>
        <h1 id="welcome" className="text-balance font-semibold text-lg leading-snug">
          Edit photos by asking
        </h1>
        <p className="mt-1.5 text-pretty text-secondary">
          Blackhole Photo works with the agent you already use. It runs on this computer with your own plan.
        </p>
      </div>
      <AgentList />
      <p className="text-pretty text-secondary text-xs">
        When you send a message, your agent also gets a picture of what you selected. It can change the open document, but it cannot read or
        save your files. You can undo each reply.
      </p>
      <button
        type="button"
        onClick={onDone}
        className={
          ready
            ? "self-start rounded-lg bg-accent px-3.5 py-1.5 font-medium text-on-accent hover:bg-accent-hover"
            : "self-start rounded-lg border border-line-strong px-3.5 py-1.5 font-medium hover:bg-hover"
        }
      >
        {ready ? "Start editing" : "Continue without an agent"}
      </button>
    </section>
  );
}
