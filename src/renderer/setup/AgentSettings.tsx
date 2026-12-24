import { AGENTS, type AgentId, type ChatAppId } from "@shared/agent";
import type { ChatAppState } from "@shared/outside";
import clsx from "clsx";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { AgentIcon } from "../chat/AgentIcon";
import { readableError } from "../chat/errors";
import { ActionButton } from "../ui/ActionButton";
import { useAgentOrder, useAgentSetup } from "./AgentSetup";

const OWN_CHATS: Record<ChatAppState["setup"], string> = {
  none: "Not connected",
  connected: "Connected. Start a new chat there.",
  outdated: "Its skills are from another version of this app.",
  "by-hand": "Set up by hand",
  left: "Disconnected, but its plugin is still there.",
};

const CONNECT: Partial<Record<ChatAppState["setup"], string>> = { none: "Connect", "by-hand": "Connect", outdated: "Update" };

const ZIP_APPS: AgentId[] = ["codex", "claude"] satisfies ChatAppId[];

type Change = (work: Promise<ChatAppState[]>) => Promise<void>;

function readyText(agent: AgentId, setup: ChatAppState["setup"] | undefined) {
  if (setup === "outdated" || setup === "left") return `Ready here. ${OWN_CHATS[setup]}`;
  const where = !setup || setup === "none" ? "Ready here" : "Ready here and in its own chats";
  const { note } = AGENTS[agent];
  return note ? `${where}. ${note}` : where;
}

type Doing = { busy: boolean; change: (label: string, work: Promise<ChatAppState[]>) => Promise<void> };

function OwnChats({ agent, setup, asks, connect, busy, change }: ChatAppState & Doing & { connect: ReactNode }) {
  const { name } = AGENTS[agent];
  const removeLabel = setup === "left" ? "Remove" : "Disconnect";
  return (
    <>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 text-xs">
          <p>In its own chats</p>
          <p className="text-pretty text-secondary">{OWN_CHATS[setup]}</p>
        </div>
        {connect}
        {setup !== "none" && (
          <ActionButton
            aria-label={`${removeLabel} ${name}`}
            disabled={busy}
            onClick={() => change(setup === "left" ? "Removing…" : "Disconnecting…", window.chatApps.disconnect(agent))}
          >
            {removeLabel}
          </ActionButton>
        )}
      </div>
      {setup !== "none" && setup !== "left" && (
        <label className="flex items-start gap-2.5 text-xs">
          <input
            type="checkbox"
            checked={asks}
            disabled={busy}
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
      {ZIP_APPS.includes(agent) && (
        <div className="flex items-center gap-3 text-xs">
          <p className="flex-1 text-pretty text-secondary">Or set up its desktop app by hand</p>
          <ActionButton
            aria-label={`Save the ZIP for ${name}`}
            disabled={busy}
            onClick={() => change("Saving…", window.chatApps.saveZip(agent))}
          >
            Save ZIP
          </ActionButton>
        </div>
      )}
    </>
  );
}

function AgentSettingsRow({ agent, app, onChange }: { agent: AgentId; app: ChatAppState | undefined; onChange: Change }) {
  const { state, status, problem, action } = useAgentSetup(agent);
  const [open, setOpen] = useState(false);
  const [doing, setDoing] = useState("");
  const [failure, setFailure] = useState("");
  const { name, ability } = AGENTS[agent];
  const isMissing = state?.kind === "missing";
  const canOpen = !isMissing || (app && app.setup !== "none") || ZIP_APPS.includes(agent);
  const connectLabel = app && !isMissing && CONNECT[app.setup];
  const change = async (label: string, work: Promise<ChatAppState[]>) => {
    setDoing(label);
    setFailure("");
    await onChange(work).catch((error) => setFailure(readableError(error)));
    setDoing("");
  };
  const connect = app && connectLabel && (
    <ActionButton
      aria-label={`${connectLabel} ${name}`}
      disabled={!!doing}
      onClick={() => change(app.setup === "outdated" ? "Updating…" : "Connecting…", window.chatApps.connect(app.agent))}
    >
      {connectLabel}
    </ActionButton>
  );
  return (
    <li className="flex flex-col gap-3 px-3.5 py-3">
      <div className="relative flex items-center gap-3">
        {canOpen && (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${name} settings`}
            onClick={() => setOpen(!open)}
            className="absolute -inset-x-2 -inset-y-1.5 rounded-lg"
          />
        )}
        <AgentIcon agent={agent} />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{name}</p>
          <p role="status" className="text-pretty text-secondary text-xs [overflow-wrap:anywhere]">
            {doing || (state?.kind === "ready" ? readyText(agent, app?.setup) : status)}
          </p>
        </div>
        <div className="relative flex shrink-0">{action || (!open && app?.setup !== "by-hand" && connect)}</div>
        {canOpen && <ChevronRight size={14} strokeWidth={1.75} className={clsx("shrink-0 text-tertiary", open && "rotate-90")} />}
      </div>
      {[problem, failure].filter(Boolean).map((text) => (
        <p key={text} role="alert" className="text-pretty text-failed text-xs [overflow-wrap:anywhere]">
          {text}
        </p>
      ))}
      {open && canOpen && (
        <div className="flex flex-col gap-3 pl-10">
          <div className="text-xs">
            <p>In this app</p>
            <p className="text-pretty text-secondary">{ability}</p>
          </div>
          {app && <OwnChats {...app} connect={connect} busy={!!doing} change={change} />}
        </div>
      )}
    </li>
  );
}

export function AgentSettings() {
  const [apps, setApps] = useState<ChatAppState[]>([]);
  const order = useAgentOrder();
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
  return (
    <>
      <p className="text-pretty text-secondary">
        Use each agent here. Connect it to design from its own chats too. Connecting also approves the Blackhole Design tools there, so it
        does not ask before each step.
      </p>
      <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
        {order.map((agent) => (
          <AgentSettingsRow key={agent} agent={agent} app={apps.find((app) => app.agent === agent)} onChange={follow} />
        ))}
      </ul>
    </>
  );
}
