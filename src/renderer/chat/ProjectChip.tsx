import type { Project } from "@shared/chat";
import { Folder, X } from "lucide-react";
import { CHIP } from "./ContextChip";
import { chat } from "./state";

export function ProjectChip({ project }: { project: Project }) {
  return (
    <span className={CHIP}>
      <span className="grid size-6 shrink-0 place-items-center text-tertiary">
        <Folder size={14} strokeWidth={1.75} />
      </span>
      <span className="truncate font-medium" title={project.path}>
        {project.name}
      </span>
      <span className="shrink-0 text-secondary">Project</span>
      <button
        type="button"
        aria-label={`Remove project ${project.name}`}
        onClick={chat.removeProject}
        className="grid size-5 shrink-0 place-items-center rounded text-tertiary hover:bg-hover hover:text-primary"
      >
        <X size={13} strokeWidth={2} />
      </button>
    </span>
  );
}
