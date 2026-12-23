import type { EditorStatus } from "@shared/shell";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

export function EditorSlot() {
  const slot = useRef<HTMLElement>(null);
  const [status, setStatus] = useState<EditorStatus>({ kind: "loading" });

  useEffect(() => {
    const stop = window.shell.onEditorStatus(setStatus);
    void window.shell.getEditorStatus().then(setStatus);
    return stop;
  }, []);

  useLayoutEffect(() => {
    const element = slot.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const { x, y, width, height } = element.getBoundingClientRect();
      window.shell.setEditorBounds({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <main ref={slot} aria-label="Editor" className="grid min-w-0 flex-1 place-items-center bg-canvas">
      {status.kind === "loading" && (
        <p role="status" className="animate-pulse text-tertiary">
          Opening the editor…
        </p>
      )}
      {status.kind === "stopped" && (
        <div role="alert" className="flex max-w-sm flex-col items-center gap-3 text-center">
          <h1 className="font-semibold text-base">The editor stopped</h1>
          <p className="text-secondary">{status.reason}</p>
          <button
            type="button"
            onClick={() => window.shell.restartEditor()}
            className="rounded-lg bg-accent px-3.5 py-1.5 font-medium text-on-accent hover:bg-accent-hover"
          >
            Restart editor
          </button>
        </div>
      )}
    </main>
  );
}
