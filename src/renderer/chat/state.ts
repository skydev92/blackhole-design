import { AGENT_IDS, type AgentId, type AgentState } from "@shared/agent";
import type {
  AgentMessage,
  AgentPart,
  Attachment,
  ChatEvent,
  ContextRequest,
  Conversation,
  ConversationSummary,
  Message,
  MessageContext,
  UserMessage,
} from "@shared/chat";
import { MAX_FILE_BYTES } from "@shared/chat";
import { type Area, documentInFront } from "@shared/editor";
import { create } from "zustand";
import { useEditor } from "../editor-state";
import { readableError } from "./errors";
import { canReply, currentModel } from "./models";

export type Draft = { text: string; attachments: Attachment[]; reading: string[]; withContext: boolean };

type ChatState = {
  agents: Partial<Record<AgentId, AgentState>>;
  conversations: ConversationSummary[];
  conversation: Conversation;
  draft: Draft;
  notice: string | undefined;
  saveErrors: Record<string, string>;
  workingId: string | undefined;
  choosing: boolean;
  asked: number;
};

export const sendsContext = ({ withContext }: Draft, area: Area | null) => withContext || area !== null;

const EMPTY_DRAFT: Draft = { text: "", attachments: [], reading: [], withContext: true };

const newConversation = (previous?: Conversation): Conversation => ({
  id: crypto.randomUUID(),
  title: "New chat",
  updatedAt: Date.now(),
  agent: previous?.agent ?? "codex",
  models: previous?.models ?? {},
  sessions: {},
  project: previous?.project,
  messages: [],
});

export const useCanRetry = (replyId: string) =>
  useChat((state) => !state.workingId && !state.choosing && canReply(state) && state.conversation.messages.at(-1)?.id === replyId);

export const useChat = create<ChatState>()(() => ({
  agents: {},
  conversations: [],
  conversation: newConversation(),
  draft: EMPTY_DRAFT,
  notice: undefined,
  saveErrors: {},
  workingId: undefined,
  choosing: false,
  asked: 0,
}));

const { getState: get, setState: set } = useChat;

const running = new Map<string, Conversation>();
const drafts = new Map<string, Draft>();
const undoing = new Map<string, Pick<Outgoing, "before" | "redo" | "onTakenBack">>();
let unsent: Conversation[] = [];
let openRequest = 0;
let draftNumber = 0;

function show(conversation: Conversation) {
  const { conversation: previous, draft } = get();
  draftNumber++;
  dropChoice();
  drafts.set(previous.id, { ...draft, reading: [] });
  if (!previous.messages.length && (draft.text || draft.attachments.length)) unsent.push(previous);
  set({ conversation, draft: drafts.get(conversation.id) ?? EMPTY_DRAFT, notice: undefined });
  unsent = unsent.filter(({ id }) => id !== conversation.id);
}

async function save(conversation: Conversation) {
  const report = (error: string) => set(({ saveErrors }) => ({ saveErrors: { ...saveErrors, [conversation.id]: error } }));
  try {
    await window.chat.save(conversation);
    report("");
  } catch (error) {
    return report(`This chat could not be saved. ${readableError(error)}`);
  }
  set({ conversations: await window.chat.list() });
}

function update(conversation: Conversation) {
  if (running.has(conversation.id)) running.set(conversation.id, conversation);
  if (get().conversation.id === conversation.id) set({ conversation });
}

function configure(choice: Partial<Pick<Conversation, "agent" | "models" | "project">>) {
  const next = { ...get().conversation, ...choice };
  update(next);
  if (!running.has(next.id)) {
    if (next.messages.length) void save(next);
    return;
  }
  if (preparing && "project" in choice && !choice.project) preparing.project = undefined;
  const undone = [...undoing.values()].find(({ before }) => before.id === next.id);
  const kept = preparing?.before ?? undone?.before ?? next;
  if ("project" in choice && kept.messages.length) void save({ ...kept, project: choice.project });
}

function applyPart(parts: AgentPart[], part: AgentPart) {
  const index = parts.findIndex(({ id }) => id === part.id);
  return index === -1 ? [...parts, part] : parts.with(index, part);
}

export function reduce(message: AgentMessage, event: ChatEvent): AgentMessage {
  const put = (part: AgentPart) => ({ ...message, parts: applyPart(message.parts, part) });
  switch (event.type) {
    case "delta": {
      const current = message.parts.find((part) => part.id === event.messageId);
      return put({ type: "text", id: event.messageId, text: (current?.type === "text" ? current.text : "") + event.text });
    }
    case "message":
      return put({ type: "text", id: event.messageId, text: event.text });
    case "lost":
      return put({ type: "text", id: `${event.imageId}-error`, text: event.text, lost: true });
    case "step":
      return put({ type: "step", id: event.stepId, tool: event.tool, input: event.input, status: event.status });
    case "image":
      return put({ type: "image", id: `${event.imageId}-image`, file: event.path });
    case "placed": {
      const image = message.parts.find((part) => part.id === `${event.imageId}-image`);
      return image?.type === "image" ? put({ ...image, placed: true }) : message;
    }
    case "edit":
      return put({ type: "edit", id: `edit-${event.edit.documentKey}`, edit: event.edit });
    case "offer":
      return put({ type: "offer", id: "offer", request: event.request });
    case "end": {
      const parts = message.parts.map((part) =>
        part.type === "step" && part.status === "running" ? { ...part, status: "failed" as const } : part,
      );
      const status =
        event.outcome === "failed" ? { kind: "failed" as const, reason: event.reason, message: event.message } : { kind: event.outcome };
      return { ...message, parts, status };
    }
    case "session":
      return { ...message, accepted: true };
  }
}

function receive(turnId: string, event: ChatEvent) {
  const conversation = [...running.values()].find(({ messages }) => messages.at(-1)?.id === turnId);
  const message = conversation?.messages.at(-1);
  if (!conversation || message?.role !== "agent") return;
  let next: Conversation = { ...conversation, messages: conversation.messages.with(-1, reduce(message, event)) };
  if (event.type === "session") {
    const seen = next.sessions[message.agent]?.seen ?? 0;
    next = { ...next, sessions: { ...next.sessions, [message.agent]: { id: event.sessionId, seen } } };
  }
  if (event.type === "end") {
    const session = next.sessions[message.agent];
    const sessions = { ...next.sessions };
    if (event.outcome === "failed" && event.reason === "session-lost") delete sessions[message.agent];
    else if (session && message.accepted && event.outcome !== "failed")
      sessions[message.agent] = { ...session, seen: next.messages.length };
    next = { ...next, sessions, updatedAt: Date.now() };
  }
  const earlier = undoing.get(turnId);
  const { parts } = next.messages.at(-1) as AgentMessage;
  const answered = parts.some((part) => (part.type === "text" ? !part.lost && part.text.trim() : part.type !== "step"));
  if (answered && earlier) {
    undoing.delete(turnId);
    void earlier.redo?.release();
    void save(next);
  }
  if (event.type === "end" && !answered && earlier) {
    const lostImage = parts.filter((part) => part.type === "text").find((part) => part.lost);
    const { [message.agent]: session, ...others } = earlier.before.sessions;
    const lost = event.outcome === "failed" && event.reason === "session-lost";
    next = { ...earlier.before, project: next.project, sessions: lost || !session ? others : { ...others, [message.agent]: session } };
    if (get().conversation.id === next.id && event.outcome !== "stopped")
      set({ notice: event.outcome === "failed" ? event.message : (lostImage?.text ?? "The agent ended without an answer.") });
    putBack(earlier.redo);
    earlier.onTakenBack?.();
  }
  update(next);
  if (event.type !== "end") return;
  undoing.delete(turnId);
  running.delete(next.id);
  if (event.outcome === "failed" && event.reason === "signed-out") nextProbe(message.agent);
  set(({ agents }) => {
    const state = agents[message.agent];
    const expired = event.outcome === "failed" && event.reason === "signed-out" && state?.kind === "ready";
    return {
      workingId: undefined,
      agents: expired ? { ...agents, [message.agent]: { kind: "signed-out", version: state.version } } : agents,
    };
  });
  void save(next);
}

const spoken = (message: Message) =>
  message.role === "user"
    ? message.text
    : message.parts
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n");

const cancelled = (message: Message | undefined) =>
  message?.role === "agent" && message.status.kind === "stopped" && !message.accepted && !message.parts.length;

const unseen = ({ messages, sessions, agent }: Conversation) =>
  messages.slice(sessions[agent]?.seen ?? 0).filter((message, index, all) => !cancelled(message) && !cancelled(all[index + 1]));

function earlierMessages(conversation: Conversation) {
  const lines = unseen(conversation)
    .map((message) => ({ who: message.role === "user" ? "Person" : "Assistant", text: spoken(message) }))
    .filter(({ text }) => text)
    .map(({ who, text }) => `${who}: ${text}`);
  return lines.length ? `<earlier-messages>\n${lines.join("\n\n")}\n</earlier-messages>` : "";
}

const attachmentsOf = (messages: Message[]) => messages.flatMap((message) => (message.role === "user" ? message.attachments : []));

function questionOf({ messages }: Conversation, replyId: string) {
  const question = messages[messages.findIndex(({ id }) => id === replyId) - 1];
  return question?.role === "user" ? question : undefined;
}

let undoingFirst = false;

export async function undoFirst(work: () => Promise<void>) {
  if (undoingFirst) return;
  undoingFirst = true;
  try {
    await work();
  } finally {
    undoingFirst = false;
  }
}

export async function undoStep(documentKey: string, from: number, to: number): Promise<Redo> {
  const release = () => window.editor.holdUnsaved(documentKey, false).catch(() => undefined);
  await window.editor.holdUnsaved(documentKey, true);
  try {
    await window.editor.goToRevision(documentKey, from, to);
  } catch (error) {
    await release();
    throw error;
  }
  return { restore: () => window.editor.goToRevision(documentKey, to, from).finally(release), release };
}

async function undoEdits(question: UserMessage, replies: Conversation["messages"]) {
  const document = documentInFront(useEditor.getState());
  const edits = replies.flatMap((message) => (message.role === "agent" ? message.parts : [])).filter((part) => part.type === "edit");
  let revision = document?.revision;
  let from: number | undefined;
  for (const { edit } of edits.toReversed()) {
    const { documentKey, before, after, mixed } = edit;
    if (documentKey !== document?.key || question.context?.documentKey !== documentKey) return undefined;
    if (revision !== before && (mixed || revision !== after || !document.undoable.includes(before))) return undefined;
    if (revision !== before) from ??= after;
    revision = before;
  }
  if (!document || revision === undefined || from === undefined) return NOTHING_UNDONE;
  return undoStep(document.key, from, revision);
}

const uniqueById = (attachments: Attachment[]) => [...new Map(attachments.map((attachment) => [attachment.id, attachment])).values()];

let preparing:
  | { before: Conversation; project: Conversation["project"]; takeBack: (notice?: string) => void; sent: Promise<boolean> }
  | undefined;

type Redo = { restore: () => Promise<void>; release: () => Promise<void> };

export const NOTHING_UNDONE: Redo = { restore: async () => undefined, release: async () => undefined };

const putBack = (redo: Redo | undefined) =>
  void redo
    ?.restore()
    .catch(() =>
      set({ notice: "The earlier changes are still undone. If the reply offers Redo in that design, choose it to bring them back." }),
    );

type Outgoing = {
  before: Conversation;
  base: Conversation;
  text: string;
  attachments: Attachment[];
  about: ContextRequest | null | undefined;
  redo?: Redo | undefined;
  onTakenBack?: () => void;
};

async function start({ before, base, text, attachments, about, redo, onTakenBack }: Outgoing) {
  const turnId = crypto.randomUUID();
  const { id, agent } = base;
  const question: UserMessage = { role: "user", id: crypto.randomUUID(), text, attachments };
  const answer: AgentMessage = { role: "agent", id: turnId, agent, parts: [], status: { kind: "running" } };
  const pending: Conversation = {
    ...base,
    title: base.messages.length ? base.title : (text || attachments[0]?.name || "New chat").replace(/\s+/g, " ").slice(0, 60),
    updatedAt: Date.now(),
    messages: [...base.messages, question, answer],
  };
  const { promise: sent, resolve: finish } = Promise.withResolvers<boolean>();
  const attempt = {
    before,
    project: base.project,
    sent,
    takeBack(notice?: string) {
      preparing = undefined;
      const back = { ...before, project: running.get(id)?.project };
      running.delete(id);
      update(back);
      if (back.messages.length && back.project !== before.project) void save(back);
      set({ workingId: undefined, notice });
      putBack(redo);
      onTakenBack?.();
      finish(false);
    },
  };
  openRequest++;
  preparing = attempt;
  running.set(id, pending);
  update(pending);
  set({ workingId: id, notice: undefined });

  let context: MessageContext | null | undefined;
  try {
    context = about && (await window.chat.captureContext(id, about));
  } catch (error) {
    if (preparing === attempt) attempt.takeBack(readableError(error));
    return;
  }
  if (preparing !== attempt) return;
  preparing = undefined;
  const next: Conversation = { ...(running.get(id) ?? pending), messages: [...base.messages, { ...question, context }, answer] };
  running.set(id, next);
  update(next);
  if (redo) undoing.set(turnId, { before, redo, onTakenBack });
  else void save(next);
  window.chat.send({
    turnId,
    conversationId: id,
    agent,
    model: currentModel(get().agents[agent], base.models[agent])?.id,
    sessionId: base.sessions[agent]?.id,
    earlier: earlierMessages(base),
    text,
    attachments: uniqueById([...attachmentsOf(base.messages), ...attachments]),
    unsent: uniqueById([...attachmentsOf(unseen(base)), ...attachments]).map(({ id: attachment }) => attachment),
    context,
    project: attempt.project,
  });
  finish(true);
}

const probes = new Map<AgentId, number>();

function nextProbe(agent: AgentId) {
  const next = (probes.get(agent) ?? 0) + 1;
  probes.set(agent, next);
  return next;
}

const mayLeave = () => preparing?.sent ?? true;

async function pagesOf(name: string, bytes: Uint8Array) {
  if (!/\.pdf$/i.test(name)) return [];
  const { pdfPages } = await import("./pdf");
  return pdfPages(name, bytes);
}

async function resend(messageId: string, text: string) {
  const { conversation, workingId, choosing } = get();
  const index = conversation.messages.findIndex(({ id }) => id === messageId);
  const message = conversation.messages[index];
  if (message?.role !== "user" || workingId || choosing) return;
  if (!canReply(get()) || (!text.trim() && !message.attachments.length)) return;
  const { agent } = conversation;
  const session = conversation.sessions[agent];
  const sessions = session && session.seen <= index ? { [agent]: session } : {};
  const keepText = () => {
    if (text.trim() === message.text) return;
    const add = (draft: Draft) => ({ ...draft, text: [text, draft.text].filter(Boolean).join("\n") });
    if (get().conversation.id === conversation.id) set(({ draft }) => ({ draft: add(draft) }));
    else drafts.set(conversation.id, add(drafts.get(conversation.id) ?? EMPTY_DRAFT));
  };
  let redo: Redo | undefined;
  try {
    redo = await undoEdits(message, conversation.messages.slice(index));
  } catch {
    keepText();
    return set({ notice: "The editor could not undo the earlier reply. Finish your edit there, then send again." });
  }
  if (get().conversation !== conversation || get().workingId || get().choosing) {
    putBack(redo);
    return keepText();
  }
  void start({
    before: conversation,
    base: redo ? { ...conversation, sessions, messages: conversation.messages.slice(0, index) } : conversation,
    text: text.trim(),
    attachments: message.attachments,
    about: message.context,
    redo,
    onTakenBack: keepText,
  });
}

let choice = 0;

function dropChoice() {
  choice++;
  openRequest++;
  set({ choosing: false });
}

const NO_FOLDER = "That folder could not be opened. Choose it again.";

export const chat = {
  async init() {
    window.chat.onEvent(receive);
    useChat.subscribe(({ agents, conversation: { agent } }, before) => {
      const isNew = agent !== before.conversation.agent || before.agents[agent]?.kind !== "ready";
      if (isNew && agents[agent]?.kind === "ready") void chat.prepare(agent);
    });
    for (const agent of AGENT_IDS) void chat.probe(agent);
    window.shell.onFocus(() => {
      for (const agent of AGENT_IDS) if (get().agents[agent] && get().agents[agent]?.kind !== "ready") void chat.probe(agent);
    });
    const request = openRequest;
    const { draft } = get();
    const conversations = await window.chat.list();
    set({ conversations });
    const [latest] = conversations;
    if (latest && request === openRequest && draft === get().draft) await chat.open(latest.id);
  },

  async probe(agent: AgentId) {
    const probe = nextProbe(agent);
    const state = await window.agents.probe(agent);
    if (probe === probes.get(agent)) set(({ agents }) => ({ agents: { ...agents, [agent]: state } }));
  },

  async prepare(agent: AgentId) {
    const probe = probes.get(agent);
    const state = await window.agents.prepare(agent);
    if (state && probe === probes.get(agent)) set(({ agents }) => ({ agents: { ...agents, [agent]: state } }));
  },

  async open(id: string) {
    if (!(await mayLeave())) return;
    const request = ++openRequest;
    const { draft } = get();
    const loaded = running.get(id) ?? (await window.chat.load(id));
    if (!loaded || request !== openRequest || draft !== get().draft) return;
    const last = loaded.messages.at(-1);
    const interrupted = last?.role === "agent" && last.status.kind === "running" && !running.has(id);
    const conversation = interrupted ? { ...loaded, messages: loaded.messages.with(-1, { ...last, status: { kind: "stopped" } }) } : loaded;
    show(conversation);
  },

  async create() {
    if (!(await mayLeave())) return;
    show(unsent.at(-1) ?? newConversation(get().conversation));
  },

  async remove(id: string) {
    if (running.has(id)) return;
    await window.chat.remove(id);
    if (get().conversation.id === id) await chat.create();
    drafts.delete(id);
    set({ conversations: await window.chat.list() });
  },

  focus: () => set(({ asked }) => ({ asked: asked + 1 })),

  pickReadyAgent() {
    const { agents, conversation } = get();
    const ready = AGENT_IDS.find((id) => agents[id]?.kind === "ready");
    if (ready && agents[conversation.agent]?.kind !== "ready" && !conversation.messages.length) configure({ agent: ready });
  },

  ask: () =>
    set(({ draft, asked }) => ({
      draft: { ...draft, withContext: draft.withContext || useEditor.getState().area === null },
      asked: asked + 1,
    })),

  async showContext(context: MessageContext) {
    set({ notice: undefined });
    try {
      await window.chat.showContext(context);
      if (context.area) chat.focus();
    } catch (error) {
      set({ notice: readableError(error) });
    }
  },

  async chooseProject() {
    dropChoice();
    const mine = choice;
    set({ choosing: true });
    try {
      const project = await window.chat.chooseProject();
      if (mine !== choice) return;
      if (project) configure({ project });
      set(({ notice }) => ({ choosing: false, notice: notice === NO_FOLDER ? undefined : notice }));
    } catch {
      if (mine === choice) set({ choosing: false, notice: NO_FOLDER });
    }
  },

  removeProject() {
    dropChoice();
    configure({ project: undefined });
  },

  setContext: (withContext: boolean) => set(({ draft }) => ({ draft: { ...draft, withContext } })),

  setText: (text: string) => set(({ draft }) => ({ draft: { ...draft, text } })),

  async attach(files: File[]) {
    const { id } = get().conversation;
    const number = draftNumber;
    const named = files.map((file) => ({ file, name: file.name || "Pasted image.png" }));
    const change = (next: (draft: Draft) => Partial<Draft>) => set(({ draft }) => ({ draft: { ...draft, ...next(draft) } }));
    set({ notice: undefined });
    change(({ reading }) => ({ reading: [...reading, ...named.map(({ name }) => name)] }));
    for (const { file, name } of named) {
      try {
        if (file.size > MAX_FILE_BYTES) throw new Error(`${name} is larger than 200 MB.`);
        const bytes = new Uint8Array(await file.arrayBuffer());
        const attachment = await window.chat.attach(id, name, bytes, await pagesOf(name, bytes));
        if (number === draftNumber) change(({ attachments }) => ({ attachments: [...attachments, attachment] }));
        else await window.chat.discard(id, attachment);
      } catch (error) {
        if (number === draftNumber) set({ notice: readableError(error) });
      }
      if (number !== draftNumber) return;
      change(({ reading }) => ({ reading: reading.toSpliced(reading.indexOf(name), 1) }));
    }
  },

  detach(attachment: Attachment) {
    const { conversation, draft } = get();
    set({ draft: { ...draft, attachments: draft.attachments.filter(({ id }) => id !== attachment.id) } });
    void window.chat.discard(conversation.id, attachment);
  },

  choose: (agent: AgentId, model: string) => configure({ agent, models: { ...get().conversation.models, [agent]: model } }),

  select: (agent: AgentId) => configure({ agent }),

  async drawArea(drawing: boolean) {
    set({ notice: undefined });
    await window.editor.setArea({ drawing }).catch((error) => set({ notice: readableError(error) }));
  },

  send() {
    const { conversation, draft, workingId, choosing } = get();
    const document = documentInFront(useEditor.getState());
    const { area } = useEditor.getState();
    const text = draft.text.trim();
    if ((!text && !draft.attachments.length) || draft.reading.length || workingId || choosing) return;
    if (!canReply(get())) return;
    set({ draft: EMPTY_DRAFT });
    void start({
      before: conversation,
      base: conversation,
      text,
      attachments: draft.attachments,
      about:
        document &&
        (sendsContext(draft, area) ? { documentKey: document.key, documentName: document.name, position: document.position, area } : null),
      onTakenBack: () =>
        set(({ draft: newer }) => ({
          draft: {
            ...newer,
            text: [text, newer.text].filter(Boolean).join("\n"),
            attachments: [...draft.attachments, ...newer.attachments],
            withContext: draft.withContext,
          },
        })),
    });
  },

  stop() {
    if (preparing) {
      window.chat.cancelCapture();
      return preparing.takeBack();
    }
    const last = get().conversation.messages.at(-1);
    if (last?.role === "agent") window.chat.stop(last.id);
  },

  retry(replyId: string, redo?: Redo) {
    const { conversation, workingId, choosing } = get();
    const message = questionOf(conversation, replyId);
    if (!message || workingId || choosing || !canReply(get())) return putBack(redo);
    const { text, attachments, context } = message;
    void start({ before: conversation, base: conversation, text, attachments, about: context, redo });
  },

  sendToCodex(replyId: string, request: string) {
    const { conversation, workingId, choosing } = get();
    if (workingId || choosing) return;
    const message = questionOf(conversation, replyId);
    const base: Conversation = { ...conversation, agent: "codex" };
    void start({ before: conversation, base, text: request, attachments: message?.attachments ?? [], about: message?.context });
  },

  resend: (messageId: string, text: string) => undoFirst(() => resend(messageId, text)),
};
