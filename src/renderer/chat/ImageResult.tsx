import { assetUrl } from "@shared/chat";
import { useState } from "react";
import { ActionButton } from "../ui/ActionButton";
import { readableError } from "./errors";
import { chat, useCanRetry } from "./state";

type Props = { conversationId: string; file: string; messageId: string; unplaced: boolean; canRepeat: boolean };

export function ImageResult({ conversationId, file, messageId, unplaced, canRepeat }: Props) {
  const [problem, setProblem] = useState("");
  const canRetry = useCanRetry(messageId) && canRepeat;
  const attempt = (work: Promise<void>) => work.then(() => setProblem("")).catch((error) => setProblem(readableError(error)));
  return (
    <figure className="overflow-hidden rounded-xl border border-line bg-surface">
      <img src={assetUrl(conversationId, file)} alt="Created by the agent" className="max-h-96 w-full bg-canvas object-contain" />
      <figcaption className="flex flex-wrap items-center gap-2 p-2">
        {unplaced && <ActionButton onClick={() => attempt(window.chat.addImage(conversationId, file))}>Add to design</ActionButton>}
        <ActionButton onClick={() => attempt(window.chat.saveImage(conversationId, file))}>Save image</ActionButton>
        {unplaced && canRetry && <ActionButton onClick={() => chat.retry(messageId)}>Try again</ActionButton>}
        {problem && (
          <p role="alert" className="w-full text-failed text-xs">
            {problem}
          </p>
        )}
      </figcaption>
    </figure>
  );
}
