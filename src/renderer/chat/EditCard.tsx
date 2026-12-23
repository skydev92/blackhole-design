import { type AgentEdit, assetUrl } from "@shared/chat";
import { documentInFront, type EditorDocument } from "@shared/editor";
import { useState } from "react";
import { useEditor } from "../editor-state";
import { ActionButton } from "../ui/ActionButton";
import { Compare } from "./Compare";
import { chat, NOTHING_UNDONE, undoFirst, undoStep, useCanRetry, useChat } from "./state";

type Position = "after" | "before" | "elsewhere";

function positionOf(edit: AgentEdit, document: EditorDocument | null): Position {
  if (document?.key !== edit.documentKey) return "elsewhere";
  if (document.revision === edit.after) return "after";
  return document.revision === edit.before ? "before" : "elsewhere";
}

function whyOff(edit: AgentEdit, position: Position, document: EditorDocument | null) {
  if (edit.mixed) return "You also edited during this reply. Use Undo in the editor to go back step by step.";
  if (document?.key !== edit.documentKey) return `Open ${edit.documentName} in the editor to undo this.`;
  if (!document.undoable.includes(position === "before" ? edit.after : edit.before)) return "The editor no longer keeps that step.";
  if (position !== "elsewhere") return undefined;
  return "The design changed after this reply. Use Undo in the editor to go back step by step.";
}

function describe({ added, changed, removed, shown, documentName }: AgentEdit) {
  const groups = Object.entries({ new: added, changed, removed });
  const pictured = groups.find(([, { layers }]) => layers.some(({ id }) => id === shown[0]));
  const deleted = shown.length ? undefined : groups.find(([verb, { count }]) => verb === "removed" && count);
  const [verb, group] = pictured ?? deleted ?? groups.find(([, { count }]) => count) ?? ["changed", changed];
  const [layer] = group.layers;
  if (!layer) return { title: documentName, detail: "Changed" };
  const many = group.count > 1;
  return { title: many ? `${group.count} layers` : layer.name, detail: many ? verb : `1 ${verb} layer` };
}

export function EditCard({ edit, messageId }: { edit: AgentEdit; messageId: string }) {
  const document = useEditor(documentInFront);
  const conversationId = useChat((state) => state.conversation.id);
  const working = useChat((state) => state.workingId !== undefined || state.choosing);
  const canRetry = useCanRetry(messageId);
  const [problem, setProblem] = useState("");
  const position = positionOf(edit, document);
  const off = whyOff(edit, position, document);
  const undone = position === "before";
  const { title, detail } = describe(edit);

  const step = async () => {
    setProblem("");
    const [from, to] = undone ? [edit.before, edit.after] : [edit.after, edit.before];
    await window.editor.goToRevision(edit.documentKey, from, to);
  };
  const attempt = (work: Promise<void>, failure: string) => {
    setProblem("");
    work.catch(() => setProblem(failure));
  };
  const retry = () =>
    undoFirst(async () => {
      chat.retry(messageId, position === "after" ? await undoStep(edit.documentKey, edit.after, edit.before) : NOTHING_UNDONE);
    });
  const after = edit.pictures?.after;

  return (
    <section aria-label="Result" className="overflow-hidden rounded-xl border border-line bg-surface">
      {edit.pictures && (
        <Compare
          before={edit.pictures.before && assetUrl(conversationId, edit.pictures.before)}
          after={assetUrl(conversationId, edit.pictures.after)}
        />
      )}
      <div className="flex flex-col gap-2.5 p-3">
        <p className="flex items-baseline gap-2">
          <span className="truncate font-medium" title={title}>
            {title}
          </span>
          <span className="shrink-0 text-secondary text-xs">{undone ? "Undone" : detail}</span>
        </p>
        <div className="flex flex-wrap gap-2">
          <ActionButton
            disabled={off !== undefined || working}
            onClick={() => attempt(step(), "The editor could not go back to that step.")}
          >
            {undone ? "Redo" : "Undo"}
          </ActionButton>
          {edit.shown.length > 0 && position === "after" && (
            <ActionButton
              onClick={() => attempt(window.editor.showLayers(edit.documentKey, edit.shown), "The editor could not show this. Try again.")}
            >
              Show
            </ActionButton>
          )}
          {after && (
            <ActionButton
              onClick={() => attempt(window.chat.saveImage(conversationId, after), "The picture could not be saved. Try another folder.")}
            >
              Save image
            </ActionButton>
          )}
          {canRetry && !off && (
            <ActionButton onClick={() => attempt(retry(), "The editor could not go back to that step.")}>Try again</ActionButton>
          )}
        </div>
        {(problem || off) && <p className="text-pretty text-tertiary text-xs">{problem || off}</p>}
      </div>
    </section>
  );
}
