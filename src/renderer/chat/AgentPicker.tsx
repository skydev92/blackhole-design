import { AGENT_IDS, AGENTS, type AgentId } from "@shared/agent";
import clsx from "clsx";
import { Check, ChevronDown, Search } from "lucide-react";
import { Popover, Tabs } from "radix-ui";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useAgentSetup } from "../setup/AgentSetup";
import { AgentIcon } from "./AgentIcon";
import { currentModel } from "./models";
import { chat, useChat } from "./state";

const SEARCH_FROM = 10;

const showRow = (row: HTMLElement | null) => row?.scrollIntoView({ block: "nearest" });

const focusTab = (menu: HTMLElement | null) => menu?.querySelector<HTMLElement>("[role=tab][data-state=active]")?.focus();

function focusModels(menu: HTMLElement) {
  const entry = menu.querySelector<HTMLElement>("[role=tabpanel] :is(input, [tabindex='0'], button:not([tabindex]))");
  if (entry) entry.focus();
  else focusTab(menu);
}

function moveInMenu(event: KeyboardEvent<HTMLElement>) {
  const { key, currentTarget: menu } = event;
  const target = event.target as HTMLElement;
  const inTabs = target.role === "tab";
  if (key === "ArrowRight" && inTabs) focusModels(menu);
  if (key === "ArrowLeft" && !inTabs && !(target instanceof HTMLInputElement)) focusTab(menu);
  if (inTabs || (key !== "ArrowDown" && key !== "ArrowUp")) return;
  event.preventDefault();
  const rows = [...menu.querySelectorAll<HTMLElement>("[role=tabpanel] :is(input, button)")];
  rows.at((rows.indexOf(target) + (key === "ArrowDown" ? 1 : -1)) % rows.length)?.focus();
}

function Setup({ agent }: { agent: AgentId }) {
  const { status, problem, action } = useAgentSetup(agent);
  return (
    <div className="flex flex-col items-start gap-2.5 px-4 py-3">
      <div className="w-full">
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
      {action}
    </div>
  );
}

function Models({ agent, onDone }: { agent: AgentId; onDone: () => void }) {
  const state = useChat(({ agents }) => agents[agent]);
  const chosen = useChat(({ conversation }) => conversation.models[agent]);
  const [query, setQuery] = useState("");
  const isReady = state?.kind === "ready";
  const models = isReady ? state.models : undefined;
  const isUnknown = isReady && !models;
  useEffect(() => {
    if (isUnknown) void chat.prepare(agent);
  }, [agent, isUnknown]);

  if (!isReady) return <Setup agent={agent} />;
  if (!models)
    return (
      <p role="status" className="px-4 py-3 text-secondary">
        Starting…
      </p>
    );

  const active = currentModel(state, chosen);
  const found = models.filter(({ label }) => label.toLowerCase().includes(query.trim().toLowerCase()));
  const entry = active && found.includes(active) ? active : found[0];
  const choose = (model: string) => {
    chat.choose(agent, model);
    onDone();
  };
  return (
    <>
      {models.length >= SEARCH_FROM && (
        <label className="flex h-10 shrink-0 items-center gap-2 border-line border-b px-3 text-tertiary">
          <Search size={14} strokeWidth={1.75} />
          <input
            aria-label="Search models"
            placeholder={`Search ${models.length} models`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && query.trim() && found[0]) choose(found[0].id);
            }}
            className="min-w-0 flex-1 bg-transparent text-primary outline-none placeholder:text-tertiary"
          />
        </label>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-1.5">
        {found.map((model) => (
          <button
            key={model.id}
            ref={model === active ? showRow : undefined}
            type="button"
            tabIndex={model === entry ? 0 : -1}
            onClick={() => choose(model.id)}
            className="flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 text-left hover:bg-hover"
          >
            <span className="flex-1 truncate" title={model.label}>
              {model.label}
            </span>
            {model === active && <Check size={14} strokeWidth={2} aria-label="Selected" />}
          </button>
        ))}
        {!found.length && <p className="px-2.5 py-1.5 text-secondary">No models found</p>}
      </div>
    </>
  );
}

function AgentMenu({ onDone }: { onDone: () => void }) {
  const agents = useChat((state) => state.agents);
  const [shown, setShown] = useState(useChat((state) => state.conversation.agent));
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (agents[shown] && document.activeElement === document.body) focusTab(menu.current);
  }, [agents, shown]);
  return (
    <Tabs.Root
      ref={menu}
      orientation="vertical"
      value={shown}
      onValueChange={(agent) => setShown(agent as AgentId)}
      onKeyDown={moveInMenu}
      className="flex h-72 max-h-(--radix-popover-content-available-height) overflow-hidden rounded-xl border border-line bg-surface shadow-2xl"
    >
      <Tabs.List aria-label="Agent" className="flex w-34 shrink-0 flex-col gap-0.5 overflow-y-auto border-line border-r p-1.5">
        {AGENT_IDS.map((agent) => (
          <Tabs.Trigger
            key={agent}
            value={agent}
            className={clsx(
              "flex h-8 shrink-0 items-center gap-2 rounded-lg px-1.5 text-left hover:bg-hover data-[state=active]:bg-selected data-[state=active]:font-medium",
              agents[agent]?.kind !== "ready" && "text-tertiary",
            )}
          >
            <AgentIcon agent={agent} small />
            <span className="truncate">{AGENTS[agent].name}</span>
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <Tabs.Content key={shown} value={shown} tabIndex={-1} className="flex min-w-0 flex-1 flex-col overflow-y-auto outline-none">
        <Models agent={shown} onDone={onDone} />
      </Tabs.Content>
    </Tabs.Root>
  );
}

export function AgentPicker() {
  const [open, setOpen] = useState(false);
  const { agent, models } = useChat((state) => state.conversation);
  const state = useChat(({ agents }) => agents[agent]);
  const waiting = state?.kind === "ready" && (state.models ? "Choose a model" : "Starting…");
  const label = currentModel(state, models[agent])?.label ?? waiting;
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) for (const id of AGENT_IDS) void chat.probe(id);
      }}
    >
      <Popover.Trigger
        aria-label="Agent and model"
        className="flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-secondary hover:bg-hover hover:text-primary data-[state=open]:bg-hover"
      >
        <AgentIcon agent={agent} small />
        <span className="shrink-0">{AGENTS[agent].name}</span>
        {label && <span className="truncate text-tertiary">{label}</span>}
        <ChevronDown size={13} strokeWidth={1.75} className="shrink-0 text-tertiary" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          collisionBoundary={document.querySelector("aside")}
          aria-label="Agent and model"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            focusModels(event.currentTarget as HTMLElement);
          }}
          className="w-[min(376px,var(--radix-popover-content-available-width))]"
        >
          <AgentMenu onDone={() => setOpen(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
