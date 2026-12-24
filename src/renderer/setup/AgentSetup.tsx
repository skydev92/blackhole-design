import { AGENT_IDS, AGENTS, type AgentId, type AgentState, type SetupStep } from "@shared/agent";
import { Check, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AgentIcon } from "../chat/AgentIcon";
import { readableError } from "../chat/errors";
import { chat, useChat } from "../chat/state";
import { ActionButton } from "../ui/ActionButton";

const NEXT: Partial<Record<AgentState["kind"], { step: SetupStep; label: string; after: string }>> = {
  missing: { step: "install", label: "Install", after: "Follow the steps on the page that opened, then come back." },
  "signed-out": { step: "sign-in", label: "Sign in", after: "Finish signing in from the terminal window, then come back." },
};

const RANK: Record<AgentState["kind"], number> = { ready: 0, "signed-out": 1, broken: 1, missing: 2 };

function describe(agent: AgentId, state: AgentState | undefined) {
  if (!state) return "Looking for it on this computer…";
  if (state.kind === "missing") return "Not installed";
  if (state.kind === "signed-out") return "Installed, but signed out";
  if (state.kind === "broken") return `It did not start. ${state.message}`;
  const { ability, note } = AGENTS[agent];
  return note ? `${ability}. ${note}` : ability;
}

export function useAgentSetup(agent: AgentId) {
  const state = useChat(({ agents }) => agents[agent]);
  const [opened, setOpened] = useState<SetupStep>();
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");
  const { name } = AGENTS[agent];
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
  const status = next && opened === next.step ? next.after : describe(agent, state);
  let action = null;
  if (next && opened !== next.step)
    action = (
      <ActionButton aria-label={`${next.label} ${name}`} onClick={() => connect(next.step)}>
        {next.label}
      </ActionButton>
    );
  else if (state && state.kind !== "ready")
    action = (
      <ActionButton aria-label={`Check ${name} again`} disabled={checking} onClick={check}>
        {checking ? "Checking…" : "Check again"}
      </ActionButton>
    );
  return { state, status, problem: state?.kind === "ready" ? "" : problem, action };
}

export function AgentRow({ agent }: { agent: AgentId }) {
  const { state, status, problem, action } = useAgentSetup(agent);
  return (
    <li className="flex items-center gap-3 px-3.5 py-3">
      <AgentIcon agent={agent} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{AGENTS[agent].name}</p>
        <p role="status" className="text-pretty text-secondary text-xs [overflow-wrap:anywhere]">
          {status}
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
      {action}
    </li>
  );
}

export function useAgentOrder(): AgentId[] {
  const agents = useChat((state) => state.agents);
  const ranks = AGENT_IDS.map((agent) => ({ agent, state: agents[agent] }));
  if (!ranks.every(({ state }) => state)) return [...AGENT_IDS];
  return ranks.toSorted((a, b) => (a.state && b.state ? RANK[a.state.kind] - RANK[b.state.kind] : 0)).map(({ agent }) => agent);
}

export function AgentList() {
  const agents = useChat((state) => state.agents);
  const order = useAgentOrder();
  const list = useRef<HTMLUListElement>(null);
  const [all, setAll] = useState(false);
  const installed = order.filter((agent) => agents[agent]?.kind !== "missing");
  const missing = order.filter((agent) => agents[agent]?.kind === "missing");
  if (!all && !installed.length) setAll(true);
  const folded = !all && AGENT_IDS.every((agent) => agents[agent]) && missing.length > 0;
  const unfold = () => {
    flushSync(() => setAll(true));
    list.current?.children[installed.length]?.querySelector("button")?.focus();
  };
  return (
    <ul
      ref={list}
      onFocus={folded ? undefined : () => setAll(true)}
      className="divide-y divide-line rounded-xl border border-line bg-surface"
    >
      {(folded ? installed : order).map((agent) => (
        <AgentRow key={agent} agent={agent} />
      ))}
      {folded && (
        <li>
          <button
            type="button"
            aria-expanded={false}
            onClick={unfold}
            className="flex w-full items-center gap-2 rounded-b-xl px-3.5 py-2.5 text-left text-secondary hover:bg-hover hover:text-primary"
          >
            {missing.map((agent) => (
              <AgentIcon key={agent} agent={agent} small />
            ))}
            <span className="flex-1 pl-1">
              {missing.length === 1 ? "1 more agent to install" : `${missing.length} more agents to install`}
            </span>
            <ChevronDown size={14} strokeWidth={1.75} className="text-tertiary" />
          </button>
        </li>
      )}
    </ul>
  );
}
