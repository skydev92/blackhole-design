import { AGENT_IDS, type AgentId, type AgentState, type SetupStep } from "@shared/agent";
import clsx from "clsx";
import { Check } from "lucide-react";
import { useState } from "react";
import { readableError } from "../chat/errors";
import { AGENT_DOT, AGENT_NAMES } from "../chat/names";
import { chat, useChat } from "../chat/state";
import { ActionButton } from "../ui/ActionButton";

const ABILITIES: Record<AgentId, string> = {
  codex: "Edits your design and creates new images",
  claude: "Edits your design with the editor's tools",
};

const NEXT: Partial<Record<AgentState["kind"], { step: SetupStep; label: string; after: string }>> = {
  missing: { step: "install", label: "Install", after: "Follow the steps on the page that opened, then come back." },
  "signed-out": { step: "sign-in", label: "Sign in", after: "Finish signing in from the terminal window, then come back." },
};

function describe(agent: AgentId, state: AgentState | undefined) {
  if (!state) return "Looking for it on this computer…";
  if (state.kind === "missing") return "Not installed";
  if (state.kind === "signed-out") return "Installed, but signed out";
  if (state.kind === "broken") return `It did not start. ${state.message}`;
  return ABILITIES[agent];
}

export function AgentRow({ agent }: { agent: AgentId }) {
  const state = useChat(({ agents }) => agents[agent]);
  const [opened, setOpened] = useState<SetupStep>();
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");
  const next = state && NEXT[state.kind];
  const check = async () => {
    setChecking(true);
    await chat.probe(agent).finally(() => setChecking(false));
    setOpened(undefined);
  };
  const connect = async (step: SetupStep) => {
    setProblem("");
    setOpened(step);
    await window.agents.connect(agent, step).catch((error) => {
      setOpened(undefined);
      setProblem(readableError(error));
    });
  };
  return (
    <li className="flex items-center gap-3 px-3.5 py-3">
      <span className={clsx("size-2 shrink-0 rounded-full", AGENT_DOT[agent])} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{AGENT_NAMES[agent]}</p>
        <p role="status" className="text-pretty text-secondary text-xs">
          {next && opened === next.step ? next.after : describe(agent, state)}
        </p>
        {problem && (
          <p role="alert" className="text-pretty text-failed text-xs">
            {problem}
          </p>
        )}
      </div>
      {state?.kind === "ready" && (
        <span className="flex items-center gap-1.5 text-done text-xs">
          <Check size={14} strokeWidth={2} />
          Ready
        </span>
      )}
      {next && opened !== next.step && (
        <ActionButton aria-label={`${next.label} ${AGENT_NAMES[agent]}`} onClick={() => connect(next.step)}>
          {next.label}
        </ActionButton>
      )}
      {state && state.kind !== "ready" && (!next || opened === next.step) && (
        <ActionButton aria-label={`Check ${AGENT_NAMES[agent]} again`} disabled={checking} onClick={check}>
          {checking ? "Checking…" : "Check again"}
        </ActionButton>
      )}
    </li>
  );
}

export function AgentList() {
  return (
    <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
      {AGENT_IDS.map((agent) => (
        <AgentRow key={agent} agent={agent} />
      ))}
    </ul>
  );
}
