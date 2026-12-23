import { useState } from "react";

const LABEL = "pointer-events-none absolute bottom-2 rounded-md bg-black/60 px-2 py-0.5 text-white text-xs";

export function Compare({ before, after }: { before: string | null; after: string }) {
  const [position, setPosition] = useState(50);
  if (!before) return <img src={after} alt="Result" className="max-h-96 w-full rounded-t-xl bg-canvas object-contain" />;
  return (
    <div className="relative overflow-hidden rounded-t-xl bg-canvas focus-within:outline-2 focus-within:outline-accent">
      <img src={after} alt="After" className="max-h-96 w-full object-contain" />
      <img
        src={before}
        alt="Before"
        className="absolute inset-0 size-full bg-canvas object-contain"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      />
      <span className={`${LABEL} left-2`} style={{ opacity: position > 20 ? 1 : 0 }}>
        Before
      </span>
      <span className={`${LABEL} right-2`} style={{ opacity: position < 80 ? 1 : 0 }}>
        After
      </span>
      <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow" style={{ left: `${position}%` }} />
      <input
        type="range"
        aria-label="Compare before and after"
        min={0}
        max={100}
        value={position}
        onChange={(event) => setPosition(Number(event.target.value))}
        className="absolute inset-0 size-full cursor-ew-resize opacity-0"
      />
    </div>
  );
}
