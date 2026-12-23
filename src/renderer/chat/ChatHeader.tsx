import { History, Settings, SquarePen, Trash2 } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { IconButton } from "../ui/IconButton";
import { chat, useChat } from "./state";

const DAY = 86_400_000;
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const when = (updatedAt: number) => (Date.now() - updatedAt < DAY ? time : date).format(updatedAt);

export function ChatHeader({ onOpenSettings }: { onOpenSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const { id, title } = useChat((state) => state.conversation);
  const conversations = useChat((state) => state.conversations);

  return (
    <header className="flex h-11 shrink-0 items-center gap-0.5 border-line border-b pr-2 pl-4">
      <h1 className="min-w-0 flex-1 truncate font-semibold">{title}</h1>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <IconButton label="Chat history" icon={History} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={6}
            collisionPadding={8}
            aria-label="Chat history"
            className="max-h-[60vh] w-76 overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-2xl"
          >
            {conversations.length === 0 && <p className="px-2.5 py-2 text-secondary">Your chats will appear here.</p>}
            <ul>
              {conversations.map((conversation) => (
                <li key={conversation.id} className="group relative">
                  <button
                    type="button"
                    aria-current={conversation.id === id}
                    onClick={() => {
                      void chat.open(conversation.id);
                      setOpen(false);
                    }}
                    className="flex w-full items-baseline gap-3 rounded-lg px-2.5 py-1.5 text-left hover:bg-hover aria-[current=true]:bg-selected"
                  >
                    <span className="min-w-0 flex-1 truncate">{conversation.title}</span>
                    <span className="text-tertiary text-xs group-focus-within:invisible group-hover:invisible">
                      {when(conversation.updatedAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${conversation.title}`}
                    onClick={() => void chat.remove(conversation.id)}
                    className="absolute top-1 right-1.5 grid size-6 place-items-center rounded-md text-tertiary opacity-0 hover:text-failed focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <Trash2 size={14} strokeWidth={1.75} />
                  </button>
                </li>
              ))}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <IconButton label="Settings" icon={Settings} onClick={onOpenSettings} />
      <IconButton label="New chat" icon={SquarePen} onClick={chat.create} />
    </header>
  );
}
