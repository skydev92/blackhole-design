import type { AgentId } from "@shared/agent";
import type { ChatAppState } from "@shared/outside";
import clsx from "clsx";
import { useEffect, useState } from "react";
import { readableError } from "../chat/errors";
import { AGENT_DOT } from "../chat/names";
import { useChat } from "../chat/state";
import { ActionButton } from "../ui/ActionButton";

const APPS: Record<AgentId, { name: string; command: string }> = {
  codex: { name: "Codex", command: "codex" },
  claude: { name: "Claude Code", command: "claude" },
};

const SETUP: Record<ChatAppState["setup"], string> = {
  none: "Not connected",
  connected: "Connected. Start a new chat there to use it.",
  outdated: "Its skills are from another version of this app.",
  "by-hand": "Set up by hand",
  left: "Disconnected, but its plugin is still there.",
};

const CONNECT: Partial<Record<ChatAppState["setup"], string>> = { none: "Connect", "by-hand": "Connect", outdated: "Update" };

type Change = (work: Promise<ChatAppState[]>) => Promise<void>;

function ChatApp({ agent, setup, asks, onChange }: ChatAppState & { onChange: Change }) {
  const isMissing = useChat(({ agents }) => agents[agent]?.kind === "missing");
  const [doing, setDoing] = useState("");
  const [problem, setProblem] = useState("");
  const { name, command } = APPS[agent];
  const { [setup]: connectLabel } = CONNECT;
  const removeLabel = setup === "left" ? "Remove" : "Disconnect";
  const change = async (label: string, work: Promise<ChatAppState[]>) => {
    setDoing(label);
    setProblem("");
    await onChange(work).catch((error) => setProblem(readableError(error)));
    setDoing("");
  };
  const connect = () => change(setup === "outdated" ? "Updating…" : "Connecting…", window.chatApps.connect(agent));
  return (
    <li className="flex flex-col gap-2.5 px-3.5 py-3">
      <div className="flex items-center gap-3">
        <span className={clsx("size-2 shrink-0 rounded-full", AGENT_DOT[agent])} />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{name}</p>
          <p role="status" className="text-pretty text-secondary text-xs">
            {doing || (setup === "none" && isMissing ? `Needs the ${command} command on this computer` : SETUP[setup])}
          </p>
        </div>
        {connectLabel && !isMissing && (
          <ActionButton aria-label={`${connectLabel} ${name}`} disabled={!!doing} onClick={connect}>
            {connectLabel}
          </ActionButton>
        )}
        {setup !== "none" && (
          <ActionButton
            aria-label={`${removeLabel} ${name}`}
            disabled={!!doing}
            onClick={() => change(setup === "left" ? "Removing…" : "Disconnecting…", window.chatApps.disconnect(agent))}
          >
            {removeLabel}
          </ActionButton>
        )}
      </div>
      {problem && (
        <p role="alert" className="text-pretty text-failed text-xs [overflow-wrap:anywhere]">
          {problem}
        </p>
      )}
      {setup !== "none" && setup !== "left" && (
        <label className="flex items-start gap-2.5 pl-5 text-xs">
          <input
            type="checkbox"
            checked={asks}
            disabled={!!doing}
            onChange={(event) => change("Saving…", window.chatApps.setAsks(agent, event.target.checked))}
            className="mt-0.5 accent-accent"
          />
          <span className="text-pretty">
            Ask me first
            <span className="block text-secondary">
              {asks
                ? "It asks before it uses a design, replaces a file it did not make, or discards unsaved work."
                : "It works without questions. It can use every open design, replace files in its project folder and discard unsaved work."}
            </span>
          </span>
        </label>
      )}
    </li>
  );
}

export function ChatApps() {
  const [apps, setApps] = useState<ChatAppState[]>([]);
  const [problem, setProblem] = useState("");
  const follow: Change = async (work) => {
    try {
      setApps(await work);
    } catch (error) {
      setApps(await window.chatApps.list());
      throw error;
    }
  };
  useEffect(() => {
    void window.chatApps.list().then(setApps);
  }, []);
  const save = (agent: AgentId) => {
    setProblem("");
    follow(window.chatApps.saveZip(agent)).catch((error) => setProblem(readableError(error)));
  };
  return (
    <>
      <p className="text-pretty text-secondary">
        Let Claude Code and Codex design here from their own chats. Connecting also approves the Blackhole Design tools there, so they do
        not ask before each step.
      </p>
      {apps.length === 0 ? (
        <p role="status" className="text-secondary text-xs">
          Checking…
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
          {apps.map((app) => (
            <ChatApp key={app.agent} {...app} onChange={follow} />
          ))}
        </ul>
      )}
      {problem && (
        <p role="alert" className="text-pretty text-failed text-xs">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <p className="w-full text-secondary text-xs">Or set it up by hand:</p>
        {apps.map(({ agent }) => (
          <ActionButton key={agent} onClick={() => save(agent)}>
            ZIP for {APPS[agent].name}
          </ActionButton>
        ))}
      </div>
    </>
  );
}
