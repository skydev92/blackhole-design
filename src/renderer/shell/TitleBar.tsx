import { PanelRight } from "lucide-react";

export function TitleBar({ chatOpen, onToggleChat }: { chatOpen: boolean; onToggleChat: () => void }) {
  const mac = window.shell.platform === "darwin";
  return (
    <header
      className="drag flex h-10 shrink-0 items-center border-line border-b bg-panel"
      style={{ paddingLeft: mac ? 84 : 14, paddingRight: mac ? 8 : 146 }}
    >
      <span className="font-medium text-secondary text-xs">Blackhole Design</span>
      <button
        type="button"
        aria-label={chatOpen ? "Hide chat" : "Show chat"}
        aria-pressed={chatOpen}
        title={`${chatOpen ? "Hide" : "Show"} chat (${mac ? "⇧⌘\\" : "Ctrl+Shift+\\"})`}
        onClick={onToggleChat}
        className="no-drag ml-auto grid size-7 place-items-center rounded-md text-tertiary hover:bg-hover hover:text-primary aria-pressed:text-primary"
      >
        <PanelRight size={16} strokeWidth={1.75} />
      </button>
    </header>
  );
}
