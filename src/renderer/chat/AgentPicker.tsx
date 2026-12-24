import { AGENT_IDS, AGENTS, type AgentId } from "@shared/agent";
import clsx from "clsx";
import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { currentModel } from "./models";
import { AGENT_DOT } from "./names";
import { chat, useChat } from "./state";

const UNAVAILABLE = { missing: "Not installed", "signed-out": "Signed out", broken: "Not working" };

function AgentModels({ agent }: { agent: AgentId }) {
  const state = useChat(({ agents }) => agents[agent]);
  const conversation = useChat((current) => current.conversation);
  const active = conversation.agent === agent ? currentModel(state, conversation.models[agent])?.id : undefined;
  return (
    <DropdownMenu.Group>
      <DropdownMenu.Label className="flex items-center gap-2 px-2.5 pt-2 pb-1 text-secondary text-xs">
        <span className={clsx("size-2 rounded-full", AGENT_DOT[agent])} />
        {AGENTS[agent].name}
        {state && state.kind !== "ready" && <span className="ml-auto text-tertiary">{UNAVAILABLE[state.kind]}</span>}
      </DropdownMenu.Label>
      {state?.kind === "ready" && state.models ? (
        state.models.map((model) => (
          <DropdownMenu.Item
            key={model.id}
            onSelect={() => chat.choose(agent, model.id)}
            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 outline-none data-highlighted:bg-hover"
          >
            <span className="flex-1 truncate">{model.label}</span>
            {model.id === active && <Check size={14} strokeWidth={2} aria-label="Selected" />}
          </DropdownMenu.Item>
        ))
      ) : (
        <DropdownMenu.Item
          onSelect={() => chat.select(agent)}
          className="rounded-lg px-2.5 py-1.5 text-secondary outline-none data-highlighted:bg-hover"
        >
          {!state ? "Checking…" : `${state.kind === "ready" ? "Start" : "Set up"} ${AGENTS[agent].name}`}
        </DropdownMenu.Item>
      )}
    </DropdownMenu.Group>
  );
}

export function AgentPicker() {
  const { agent, models } = useChat((state) => state.conversation);
  const model = currentModel(
    useChat((state) => state.agents[agent]),
    models[agent],
  );
  return (
    <DropdownMenu.Root onOpenChange={(open) => open && AGENT_IDS.forEach((id) => void chat.probe(id))}>
      <DropdownMenu.Trigger
        aria-label="Agent and model"
        className="flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-secondary hover:bg-hover hover:text-primary data-[state=open]:bg-hover"
      >
        <span className={clsx("size-2 shrink-0 rounded-full", AGENT_DOT[agent])} />
        <span className="shrink-0">{AGENTS[agent].name}</span>
        {model && <span className="truncate text-tertiary">{model.label}</span>}
        <ChevronDown size={13} strokeWidth={1.75} className="shrink-0 text-tertiary" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="max-h-(--radix-dropdown-menu-content-available-height) w-64 overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-2xl"
        >
          {AGENT_IDS.map((id) => (
            <AgentModels key={id} agent={id} />
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
