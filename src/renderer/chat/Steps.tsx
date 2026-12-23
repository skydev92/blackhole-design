import type { AgentPart } from "@shared/chat";
import { Check, LoaderCircle, X } from "lucide-react";

export type Step = Extract<AgentPart, { type: "step" }>;

const ICONS = {
  running: <LoaderCircle size={14} strokeWidth={2} className="animate-spin text-tertiary" aria-label="Working" />,
  done: <Check size={14} strokeWidth={2} className="text-done" aria-label="Done" />,
  failed: <X size={14} strokeWidth={2} className="text-failed" aria-label="Failed" />,
};

const LABELS: Record<string, string> = {
  editor_run: "Edit the design",
  create_image: "Create an image",
  editor_context: "Read the design",
  editor_look: "Look at the design",
  editor_find_commands: "Find the right tool",
  editor_place_image: "Place an image",
  project_files: "List the project files",
  project_search: "Search the project",
  project_read: "Read a project file",
  list_mcp_resources: "Look for resources",
  list_mcp_resource_templates: "Look for resources",
};

const ACTIONS: Record<string, string> = {
  "component.create": "create a component",
  "edit.delete": "delete layers",
  "edit.duplicate": "duplicate layers",
  "instance.create": "add an instance",
  "node.create": "add layers",
  "node.reparent": "move layers",
  "node.set": "change layers",
  "object.rename": "rename layers",
  "page.add": "add a page",
  "select.set": "select layers",
};

const readable = (id: string) =>
  id
    .split(".")
    .slice(-2)
    .map((word) => word.replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase())
    .join(": ");

function label({ tool, input }: Step) {
  const { commands } = (input ?? {}) as { commands?: unknown };
  const names = (Array.isArray(commands) ? commands : []).map((step) => step?.command).filter((name) => typeof name === "string");
  if (tool === "editor_run" && names.length) {
    const actions = [...new Set(names.map((name) => ACTIONS[name] ?? readable(name)))].join(", ");
    return actions[0]?.toUpperCase() + actions.slice(1);
  }
  return LABELS[tool] ?? tool.replaceAll("_", " ");
}

export function groupSteps(parts: AgentPart[]) {
  const groups: (Exclude<AgentPart, Step> | Step[])[] = [];
  for (const part of parts) {
    const last = groups.at(-1);
    if (part.type !== "step") groups.push(part);
    else if (Array.isArray(last) && last[0] && last[0].status === part.status && label(last[0]) === label(part)) last.push(part);
    else groups.push([part]);
  }
  return groups;
}

export function StepRow({ steps }: { steps: Step[] }) {
  const step = steps.at(-1);
  if (!step) return null;
  return (
    <details className="group text-secondary">
      <summary className="flex list-none items-center gap-2.5 rounded-md py-0.5 hover:text-primary">
        <span className="shrink-0">{ICONS[step.status]}</span>
        <span className="truncate">{label(step)}</span>
        {steps.length > 1 && <span className="shrink-0 text-tertiary">{steps.length} times</span>}
      </summary>
      <pre className="mt-1 mb-2 ml-6 max-h-48 select-text overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface px-3 py-2 font-mono text-[11px]">
        {steps.map(({ input }) => JSON.stringify(input, null, 2)).join("\n\n")}
      </pre>
    </details>
  );
}
