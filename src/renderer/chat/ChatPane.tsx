import { type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { ChatHeader } from "./ChatHeader";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { OtherChats } from "./OtherChats";
import { chat } from "./state";

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

type Props = { width: number; page: ReactNode; onOpenSettings: () => void };

export function ChatPane({ width, page, onOpenSettings }: Props) {
  const pane = useRef<HTMLElement>(null);
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    if (!dropping) return;
    const stop = () => setDropping(false);
    window.addEventListener("dragend", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragend", stop);
      window.removeEventListener("drop", stop);
    };
  }, [dropping]);

  return (
    <aside
      ref={pane}
      aria-label="Agent"
      className="relative flex shrink-0 flex-col bg-panel"
      style={{ width }}
      onDragEnter={(event) => !page && hasFiles(event) && setDropping(true)}
      onDragOver={(event) => hasFiles(event) && event.preventDefault()}
      onDragLeave={(event) => !pane.current?.contains(event.relatedTarget as Node | null) && setDropping(false)}
      onDrop={(event) => {
        event.preventDefault();
        if (page) return;
        void chat.attach([...event.dataTransfer.files]);
      }}
    >
      <OtherChats />
      {page}
      <div className={page ? "hidden" : "contents"}>
        <ChatHeader onOpenSettings={onOpenSettings} />
        <MessageList />
        <Composer />
      </div>
      {dropping && (
        <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-xl border border-accent border-dashed bg-raised font-medium">
          Drop files to attach them
        </div>
      )}
    </aside>
  );
}
