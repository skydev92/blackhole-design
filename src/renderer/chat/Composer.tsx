import { documentInFront } from "@shared/editor";
import { ArrowUp, FolderOpen, Paperclip, Square, SquareDashedMousePointer } from "lucide-react";
import { useEffect, useRef } from "react";
import { useEditor } from "../editor-state";
import { IconButton } from "../ui/IconButton";
import { AgentNotice } from "./AgentNotice";
import { AgentPicker } from "./AgentPicker";
import { AttachmentChip } from "./AttachmentChip";
import { LiveContext } from "./ContextChip";
import { ProjectChip } from "./ProjectChip";
import { chat, sendsContext, useChat } from "./state";

export function Composer() {
  const conversation = useChat((state) => state.conversation);
  const draft = useChat((state) => state.draft);
  const notice = useChat((state) => state.saveErrors[state.conversation.id] || state.notice);
  const ready = useChat((state) => state.agents[conversation.agent]?.kind === "ready");
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const workingId = useChat((state) => state.workingId);
  const choosing = useChat((state) => state.choosing);
  const open = useEditor(documentInFront);
  const area = useEditor((state) => state.area);
  const drawing = useEditor((state) => state.drawing);
  const running = workingId === conversation.id;
  const canSend = ready && !workingId && !choosing && !draft.reading.length && Boolean(draft.text.trim() || draft.attachments.length);

  const asked = useChat((state) => state.asked);
  useEffect(() => {
    if (conversation.id || asked) input.current?.focus();
  }, [conversation.id, asked]);

  return (
    <div className="flex shrink-0 flex-col gap-2 px-3 pt-1 pb-3">
      <AgentNotice />
      {workingId && !running && (
        <p role="status" className="flex items-center gap-2 px-1 text-secondary">
          Another chat is still working.
          <button
            type="button"
            onClick={() => void chat.open(workingId)}
            className="rounded-md px-1.5 py-0.5 font-medium text-primary hover:bg-hover"
          >
            Open it
          </button>
        </p>
      )}
      {notice && (
        <p role="alert" className="px-1 text-failed">
          {notice}
        </p>
      )}
      <form
        className="rounded-2xl border border-line-strong bg-surface p-2 focus-within:border-tertiary"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSend) chat.send();
        }}
      >
        {(draft.attachments.length + draft.reading.length > 0 || open || conversation.project) && (
          <div className="mb-1.5 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
            {conversation.project && <ProjectChip project={conversation.project} />}
            {open && <LiveContext document={open} area={area} included={sendsContext(draft, area)} />}
            {draft.attachments.map((attachment) => (
              <AttachmentChip key={attachment.id} attachment={attachment} onRemove={() => chat.detach(attachment)} />
            ))}
            {draft.reading.length > 0 && (
              <span
                role="status"
                className="flex h-8 max-w-52 animate-pulse items-center rounded-lg border border-line px-2.5 text-tertiary"
              >
                <span className="truncate">Reading {draft.reading[0]}…</span>
              </span>
            )}
          </div>
        )}
        <textarea
          ref={input}
          aria-label="Message"
          placeholder="Ask for a change, or describe what to design"
          value={draft.text}
          rows={2}
          onChange={(event) => chat.setText(event.target.value)}
          onPaste={(event) => {
            const files = [...event.clipboardData.files];
            if (!files.length) return;
            event.preventDefault();
            void chat.attach(files);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") return running && !drawing ? chat.stop() : (drawing || area) && void chat.drawArea(false);
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (canSend) chat.send();
          }}
          className="field-sizing-content block max-h-52 min-h-11 w-full resize-none bg-transparent px-1.5 py-1 outline-none placeholder:text-tertiary"
        />
        <div className="mt-1 flex items-center gap-1">
          <IconButton label="Attach files" icon={Paperclip} onClick={() => picker.current?.click()} />
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              void chat.attach([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
          <IconButton label="Choose a project folder" icon={FolderOpen} onClick={() => void chat.chooseProject()} />
          <IconButton
            label={drawing ? "Stop marking an area" : "Mark an area"}
            icon={SquareDashedMousePointer}
            pressed={drawing}
            disabled={!open}
            onClick={() => void chat.drawArea(!drawing)}
          />
          <AgentPicker />
          {running ? (
            <button
              type="button"
              aria-label="Stop"
              title="Stop (Esc)"
              onClick={chat.stop}
              className="ml-auto grid size-8 shrink-0 place-items-center rounded-lg bg-selected hover:bg-hover"
            >
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Send"
              title="Send (Enter)"
              disabled={!canSend}
              className="ml-auto grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-on-accent hover:bg-accent-hover disabled:bg-selected disabled:text-tertiary"
            >
              <ArrowUp size={17} strokeWidth={2.25} />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
