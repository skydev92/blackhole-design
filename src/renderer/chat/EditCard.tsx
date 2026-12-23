import { type AgentEdit, assetUrl } from "@shared/chat";
import type { EditorState } from "@shared/editor";
import { useState } from "react";
import { useEditor } from "../editor-state";
import { ActionButton } from "../ui/ActionButton";
import { Compare } from "./Compare";
import { chat, useCanRetry, useChat } from "./state";

type Position = "after" | "before" | "elsewhere";

function positionOf(edit: AgentEdit, { document }: EditorState): Position {
  if (document?.key !== edit.documentKey) return "elsewhere";
  if (document.historyState === edit.after) return "after";
  return document.historyState === edit.before ? "before" : "elsewhere";
}

function whyOff(edit: AgentEdit, position: Position, { document }: EditorState) {
  if (edit.mixed) return "You also edited during this reply. Use the editor's History panel to go back.";
  if (document?.key !== edit.documentKey) return `Open ${edit.documentName} in the editor to undo this.`;
  const target = position === "before" ? edit.after : edit.before;
  if (target && !document.historyStates.includes(target)) return "The editor no longer keeps that step in its history.";
  if (position !== "elsewhere") return undefined;
  return "The document changed after this edit. Use the editor's History panel to go back.";
}

function describe({ before, newLayers, documentName }: AgentEdit) {
  if (before === null) return "New document";
  const [layer] = newLayers ?? [];
  if (!layer) return `Changed ${documentName}`;
  return newLayers?.length === 1 ? `New layer: ${layer.name}` : `${newLayers?.length} new layers`;
}

export function EditCard({ edit, messageId }: { edit: AgentEdit; messageId: string }) {
  const editor = useEditor();
  const conversationId = useChat((state) => state.conversation.id);
  const working = useChat((state) => state.workingId !== undefined);
  const canRetry = useCanRetry(messageId);
  const [problem, setProblem] = useState("");
  const position = positionOf(edit, editor);
  const isNew = edit.before === null;
  const off = isNew ? undefined : whyOff(edit, position, editor);
  const undone = position === "before";
  const [layer] = edit.newLayers ?? [];

  const step = async () => {
    if (edit.before === null) return;
    setProblem("");
    const [from, to] = undone ? [edit.before, edit.after] : [edit.after, edit.before];
    await window.editor.goToHistoryState(edit.documentKey, from, to);
  };
  const attempt = (work: Promise<void>, failure = "The editor could not go back to that step.") => work.catch(() => setProblem(failure));
  const retry = async () => {
    if (position === "after") await step();
    chat.retry(messageId);
  };

  return (
    <section aria-label="Result" className="rounded-xl border border-line bg-surface">
      {edit.pictures && (
        <Compare
          before={edit.pictures.before && assetUrl(conversationId, edit.pictures.before)}
          after={assetUrl(conversationId, edit.pictures.after)}
        />
      )}
      <div className="flex flex-col gap-2 p-2.5">
        <p className="truncate px-1 font-medium" title={describe(edit)}>
          {describe(edit)}
          {undone && <span className="font-normal text-tertiary"> (undone)</span>}
        </p>
        <div className="flex flex-wrap gap-2">
          {!isNew && (
            <ActionButton disabled={off !== undefined || working} onClick={() => attempt(step())}>
              {undone ? "Redo" : "Undo"}
            </ActionButton>
          )}
          {layer && position === "after" && (
            <ActionButton
              onClick={() =>
                attempt(window.editor.selectLayer(edit.documentKey, layer.id), "The editor could not select that layer. Try again.")
              }
            >
              Show layer
            </ActionButton>
          )}
          {canRetry && !off && !isNew && !edit.created && <ActionButton onClick={() => attempt(retry())}>Try again</ActionButton>}
        </div>
        {(problem || off) && <p className="px-1 text-tertiary text-xs">{problem || off}</p>}
      </div>
    </section>
  );
}
