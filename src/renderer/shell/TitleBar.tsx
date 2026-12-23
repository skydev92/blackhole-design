import { documentInFront } from "@shared/editor";
import { PanelRight } from "lucide-react";
import { useEditor } from "../editor-state";

export function TitleBar({ chatOpen, onToggleChat }: { chatOpen: boolean; onToggleChat: () => void }) {
  const open = useEditor(documentInFront);
  const mac = window.shell.platform === "darwin";
  return (
    <header
      className="drag flex h-10 shrink-0 items-center border-line border-b bg-panel"
      style={{ paddingLeft: mac ? 84 : 14, paddingRight: mac ? 8 : 146 }}
    >
      <span className="shrink-0 font-medium text-xs">Blackhole Design</span>
      {open && (
        <span className="ml-2 flex min-w-0 text-secondary text-xs">
          <span className="truncate">{open.name}</span>
          {open.dirty && <span className="shrink-0">, edited</span>}
        </span>
      )}
      <button
        type="button"
        aria-label={chatOpen ? "Hide chat" : "Show chat"}
        aria-pressed={chatOpen}
        title={`${chatOpen ? "Hide" : "Show"} chat (${mac ? "⌥⌘\\" : "Ctrl+Alt+\\"})`}
        onClick={onToggleChat}
        className="no-drag ml-auto grid size-7 shrink-0 place-items-center rounded-md text-tertiary hover:bg-hover hover:text-primary aria-pressed:text-primary"
      >
        <PanelRight size={16} strokeWidth={1.75} />
      </button>
    </header>
  );
}
