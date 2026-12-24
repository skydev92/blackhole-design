import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { AgentId } from "@shared/agent";
import type { Conversation, ConversationSummary } from "@shared/chat";
import { app, protocol } from "electron";

const ID = /^[0-9a-f-]{36}$/;
const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const root = () => join(app.getPath("userData"), "conversations");

export function conversationDir(id: string) {
  if (!ID.test(id)) throw new Error("Unknown conversation.");
  return join(root(), id);
}

export const conversationFile = (id: string, file: string) => join(conversationDir(id), "files", basename(file));

export const agentFolder = (id: string, agent: AgentId) => join(conversationDir(id), agent);

export async function saveFile(id: string, file: string, bytes: Uint8Array) {
  await mkdir(join(conversationDir(id), "files"), { recursive: true });
  await writeFile(conversationFile(id, file), bytes);
}

const writes = new Map<string, Promise<unknown>>();

export async function loadConversation(id: string): Promise<Conversation | null> {
  await writes.get(id)?.catch(() => undefined);
  try {
    return JSON.parse(await readFile(join(conversationDir(id), "conversation.json"), "utf8"));
  } catch {
    return null;
  }
}

function inOrder(id: string, work: () => Promise<void>) {
  const next = (writes.get(id) ?? Promise.resolve()).then(work, work);
  writes.set(id, next);
  return next;
}

export function saveConversation(conversation: Conversation) {
  const dir = conversationDir(conversation.id);
  return inOrder(conversation.id, async () => {
    await mkdir(dir, { recursive: true });
    const temporary = join(dir, "conversation.json.tmp");
    await writeFile(temporary, JSON.stringify(conversation));
    await rename(temporary, join(dir, "conversation.json"));
  });
}

export const removeFiles = (id: string, files: string[]) =>
  Promise.all(files.map((file) => rm(conversationFile(id, file), { force: true })));

export async function sweepFiles() {
  const ids = (await readdir(root()).catch(() => [])).filter((name) => ID.test(name));
  await Promise.allSettled(
    ids.map(async (id) => {
      const saved = await readFile(join(conversationDir(id), "conversation.json"), "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return "";
        throw error;
      });
      const files = await readdir(join(conversationDir(id), "files")).catch(() => []);
      await removeFiles(
        id,
        files.filter((file) => !saved.includes(file)),
      );
    }),
  );
}

export async function listConversations(): Promise<ConversationSummary[]> {
  const ids = (await readdir(root()).catch(() => [])).filter((name) => ID.test(name));
  const conversations = await Promise.all(ids.map(loadConversation));
  return conversations
    .filter((conversation) => conversation !== null)
    .map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export const removeConversation = (id: string) => inOrder(id, () => rm(conversationDir(id), { recursive: true, force: true }));

export function serveConversationFiles() {
  protocol.handle("chat-file", async (request) => {
    const [, id = "", file = ""] = new URL(request.url).pathname.split("/");
    const type = TYPES[extname(file).toLowerCase()];
    if (!type) return new Response("Not found", { status: 404 });
    try {
      return new Response(new Uint8Array(await readFile(conversationFile(id, decodeURIComponent(file)))), {
        headers: { "content-type": type },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}
