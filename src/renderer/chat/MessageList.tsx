import { AGENTS } from "@shared/agent";
import type { AgentMessage, UserMessage } from "@shared/chat";
import clsx from "clsx";
import { ArrowDown, Check, Copy, Pencil, RotateCcw } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { IconButton } from "../ui/IconButton";
import { AgentIcon } from "./AgentIcon";
import { AttachmentChip } from "./AttachmentChip";
import { SentContext } from "./ContextChip";
import { EditCard } from "./EditCard";
import { ImageResult } from "./ImageResult";
import { canReply } from "./models";
import { groupSteps, StepRow } from "./Steps";
import { chat, useChat } from "./state";

const BOTTOM_MARGIN = 48;

function EditMessage({ message, locked, onDone }: { message: UserMessage; locked: boolean; onDone: () => void }) {
  const [text, setText] = useState(message.text);
  const blocked = locked || (!text.trim() && !message.attachments.length);
  const send = () => {
    if (blocked) return;
    onDone();
    chat.resend(message.id, text);
  };
  return (
    <form
      className="w-full rounded-xl border border-line-strong bg-surface p-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <textarea
        ref={(element) => element?.focus()}
        aria-label="Edit message"
        value={text}
        rows={3}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onDone();
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
          }
        }}
        className="block w-full resize-none bg-transparent outline-none"
      />
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-md px-2.5 py-1 hover:bg-hover">
          Cancel
        </button>
        <button
          type="submit"
          disabled={blocked}
          className="rounded-md bg-accent px-2.5 py-1 font-medium text-on-accent disabled:opacity-40"
        >
          Send
        </button>
      </div>
    </form>
  );
}

const UserBubble = memo(function UserBubble({ message, locked }: { message: UserMessage; locked: boolean }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <EditMessage message={message} locked={locked} onDone={() => setEditing(false)} />;
  return (
    <article aria-label="You" className="group flex flex-col items-end">
      <div className="flex max-w-[88%] flex-col gap-2 rounded-2xl rounded-br-md bg-selected px-3.5 py-2.5">
        {(message.attachments.length > 0 || message.context) && (
          <div className="flex flex-wrap gap-1.5">
            {message.context && <SentContext context={message.context} />}
            {message.attachments.map((attachment) => (
              <AttachmentChip key={attachment.id} attachment={attachment} />
            ))}
          </div>
        )}
        {message.text && <p className="select-text whitespace-pre-wrap break-words">{message.text}</p>}
      </div>
      <div className={clsx("flex h-7 opacity-0 focus-within:opacity-100 group-hover:opacity-100", locked && "invisible")}>
        <IconButton label="Edit" icon={Pencil} onClick={() => setEditing(true)} />
        <IconButton label="Send again" icon={RotateCcw} onClick={() => chat.resend(message.id, message.text)} />
      </div>
    </article>
  );
});

function CopyReply({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      label={copied ? "Copied" : "Copy"}
      icon={copied ? Check : Copy}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    />
  );
}

function CodexOffer({ request, messageId }: { request: string; messageId: string }) {
  const ready = useChat((state) => state.agents.codex?.kind === "ready");
  const working = useChat((state) => state.workingId !== undefined || state.choosing);
  const latest = useChat((state) => state.conversation.messages.at(-1)?.id === messageId);
  if (!latest) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="whitespace-pre-wrap border-line-strong border-l-2 pl-3 text-secondary">{request}</p>
      <button
        type="button"
        disabled={!ready || working}
        onClick={() => chat.sendToCodex(messageId, request)}
        className="flex items-center gap-2 self-start rounded-lg border border-line-strong px-3 py-1.5 font-medium hover:bg-hover disabled:text-tertiary"
      >
        <AgentIcon agent="codex" small />
        {ready ? "Create it with Codex" : "Codex is not ready"}
      </button>
      <p className="text-tertiary text-xs">Codex gets the request above, this chat and its attachments.</p>
    </div>
  );
}

const AgentReply = memo(function AgentReply({ message, conversationId }: { message: AgentMessage; conversationId: string }) {
  const { status, parts } = message;
  const text = parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n\n");
  const last = parts.at(-1);
  const waiting = status.kind === "running" && last?.type !== "text" && !(last?.type === "step" && last.status === "running");
  return (
    <article aria-label={AGENTS[message.agent].name} aria-busy={status.kind === "running"} className="group flex flex-col gap-2.5">
      {groupSteps(parts).map((part) => {
        if (Array.isArray(part)) return <StepRow key={part[0]?.id} steps={part} />;
        if (part.type === "text")
          return (
            <div key={part.id} className="markdown select-text">
              <Markdown
                remarkPlugins={[remarkGfm]}
                disallowedElements={["img"]}
                components={{ a: ({ children }) => <span>{children}</span> }}
              >
                {part.text}
              </Markdown>
            </div>
          );
        if (part.type === "edit") return <EditCard key={part.id} edit={part.edit} pictures={conversationId} messageId={message.id} />;
        if (part.type === "image") {
          const unplaced = status.kind !== "running" && !part.placed;
          return (
            <ImageResult
              key={part.id}
              conversationId={conversationId}
              file={part.file}
              messageId={message.id}
              unplaced={unplaced}
              canRepeat={!parts.some(({ type }) => type === "edit")}
            />
          );
        }
        return <CodexOffer key={part.id} request={part.request} messageId={message.id} />;
      })}
      {waiting && (
        <p role="status" className="animate-pulse text-tertiary">
          Working…
        </p>
      )}
      {status.kind === "stopped" && <p className="text-tertiary">You stopped this reply.</p>}
      {status.kind === "failed" && (
        <div role="alert" className="rounded-xl bg-failed-subtle px-3.5 py-2.5 text-failed">
          {status.message}
        </div>
      )}
      {status.kind !== "running" && text && (
        <div className="-ml-1.5 flex h-7 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
          <CopyReply text={text} />
        </div>
      )}
    </article>
  );
});

export function MessageList() {
  const conversation = useChat((state) => state.conversation);
  const list = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const { id, messages } = conversation;
  const locked = useChat((state) => state.workingId !== undefined || state.choosing || !canReply(state));
  const empty = !messages.length;

  useLayoutEffect(() => {
    if (empty || !list.current || !content.current || !atBottom) return;
    const element = list.current;
    const follow = new ResizeObserver(() => {
      element.scrollTop = element.scrollHeight;
    });
    follow.observe(content.current);
    return () => follow.disconnect();
  }, [atBottom, empty]);

  if (empty)
    return (
      <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-5 pb-6">
        <h2 className="text-balance font-semibold text-lg leading-snug">What should we design?</h2>
        <p className="mt-1.5 text-pretty text-secondary">
          Describe a screen, select a layer and ask for a change, or attach an image to work from.
        </p>
      </div>
    );

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={list}
        role="log"
        aria-label="Messages"
        onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) =>
          setAtBottom(scrollHeight - scrollTop - clientHeight < BOTTOM_MARGIN)
        }
        className="h-full overflow-y-auto"
      >
        <div ref={content} className="flex flex-col gap-3 px-4 py-4">
          {messages.map((message) =>
            message.role === "user" ? (
              <UserBubble key={message.id} message={message} locked={locked} />
            ) : (
              <AgentReply key={message.id} message={message} conversationId={id} />
            ),
          )}
        </div>
      </div>
      {!atBottom && (
        <IconButton
          label="Go to the latest message"
          icon={ArrowDown}
          onClick={() => setAtBottom(true)}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-line-strong bg-surface shadow-lg"
        />
      )}
    </div>
  );
}
