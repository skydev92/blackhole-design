import type { Attachment } from "@shared/chat";
import { assetUrl } from "@shared/chat";
import { FileText, X } from "lucide-react";
import { useChat } from "./state";

export function AttachmentChip({ attachment, onRemove }: { attachment: Attachment; onRemove?: () => void }) {
  const conversationId = useChat((state) => state.conversation.id);
  const [preview] = attachment.agentFiles;
  return (
    <span className="flex h-8 min-w-0 max-w-52 items-center gap-2 rounded-lg border border-line bg-panel pr-2 pl-1">
      {preview ? (
        <img src={assetUrl(conversationId, preview)} alt="" className="size-6 shrink-0 rounded-[5px] object-cover" />
      ) : (
        <FileText size={16} strokeWidth={1.75} className="ml-1 shrink-0 text-tertiary" />
      )}
      <span className="truncate" title={attachment.name}>
        {attachment.name}
      </span>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${attachment.name}`}
          onClick={onRemove}
          className="grid size-5 shrink-0 place-items-center rounded text-tertiary hover:bg-hover hover:text-primary"
        >
          <X size={13} strokeWidth={2} />
        </button>
      )}
    </span>
  );
}
