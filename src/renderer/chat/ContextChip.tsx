import { assetUrl, type MessageContext } from "@shared/chat";
import { type Area, documentInFront, type EditorDocument, type Subject, subjectOf } from "@shared/editor";
import clsx from "clsx";
import { File, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useEditor } from "../editor-state";
import { chat, useChat } from "./state";

const REFRESH_DELAY_MS = 60;

function useThumbnail(document: EditorDocument, area: Area | null) {
  const [url, setUrl] = useState<string>();
  const focused = useEditor((state) => state.focused);
  const key = [document.key, document.revision, document.page.id, focused, area ?? document.selectedIds].join();
  useEffect(() => {
    if (!key) return;
    let current = true;
    const timer = setTimeout(async () => {
      const png = await window.editor.thumbnail().catch(() => undefined);
      if (current) setUrl(png && URL.createObjectURL(new Blob([new Uint8Array(png)], { type: "image/png" })));
    }, REFRESH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return url;
}

function Chip({ label, detail, picture }: Pick<Subject, "label" | "detail"> & { picture: string | undefined }) {
  return (
    <>
      {picture ? (
        <img src={picture} alt="" className="size-6 shrink-0 rounded-[5px] bg-canvas object-contain" />
      ) : (
        <span className="grid size-6 shrink-0 place-items-center text-tertiary">
          <File size={14} strokeWidth={1.75} />
        </span>
      )}
      <span className="truncate font-medium" title={label}>
        {label}
      </span>
      <span className="shrink-0 text-secondary">{detail}</span>
    </>
  );
}

export const CHIP = "flex h-8 min-w-0 max-w-64 items-center gap-2 rounded-lg border border-line bg-panel pr-2 pl-1";

export function SentContext({ context }: { context: MessageContext }) {
  const conversationId = useChat((state) => state.conversation.id);
  const { kind, label, detail, file } = context;
  const inFront = useEditor((state) => documentInFront(state)?.key === context.documentKey);
  const chip = <Chip label={label} detail={detail} picture={file && assetUrl(conversationId, file)} />;
  if (!inFront || kind === "document") return <span className={CHIP}>{chip}</span>;
  return (
    <button
      type="button"
      aria-label={`${kind === "area" ? "Mark" : "Select"} this again, ${label}, ${detail}`}
      onClick={() => void chat.showContext(context)}
      className={clsx(CHIP, "hover:bg-hover")}
    >
      {chip}
    </button>
  );
}

export function LiveContext({ document, area, included }: { document: EditorDocument; area: Area | null; included: boolean }) {
  const { kind, label, detail } = subjectOf(document, area);
  const picture = useThumbnail(document, area);
  const Icon = included ? X : Plus;
  return (
    <span className={clsx(CHIP, !included && "border-dashed opacity-60")}>
      <Chip label={label} detail={detail} picture={picture} />
      <button
        type="button"
        aria-label={kind === "area" ? "Remove the area" : included ? `Do not send ${label}` : `Send ${label}`}
        onClick={() => (kind === "area" ? void chat.drawArea(false) : chat.setContext(!included))}
        className="grid size-5 shrink-0 place-items-center rounded text-tertiary hover:bg-hover hover:text-primary"
      >
        <Icon size={13} strokeWidth={2} />
      </button>
    </span>
  );
}
