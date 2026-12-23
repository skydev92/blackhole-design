import { CHAT_WIDTH } from "@shared/shell";
import type { KeyboardEvent, PointerEvent } from "react";

const STEP = 16;
const clamp = (width: number) => Math.round(Math.min(CHAT_WIDTH.max, Math.max(CHAT_WIDTH.min, width)));

export function Splitter({ width, onChange }: { width: number; onChange: (width: number) => void }) {
  const move = (event: PointerEvent<HTMLHRElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) onChange(clamp(window.innerWidth - event.clientX));
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") onChange(clamp(width + STEP));
    if (event.key === "ArrowRight") onChange(clamp(width - STEP));
  };
  return (
    <hr
      tabIndex={0}
      aria-label="Resize chat"
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={CHAT_WIDTH.min}
      aria-valuemax={CHAT_WIDTH.max}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={move}
      onDoubleClick={() => onChange(CHAT_WIDTH.initial)}
      onKeyDown={key}
      className="m-0 h-auto w-1.5 shrink-0 border-0 cursor-col-resize border-line border-l bg-panel hover:bg-selected"
    />
  );
}
