import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { AGENTS, type AgentInput } from "@shared/agent";
import { type Attachment, type ChatTurn, MAX_FILE_BYTES } from "@shared/chat";
import type { EditorBridge } from "../editor/bridge";
import { conversationFile, saveFile } from "./store";

const MAX_TEXT_BYTES = 200 * 1024;
const PLACED_AS_IS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const SHOWN_AS_IS = new Set([".png", ".jpg", ".jpeg"]);
const MAX_AS_IS_BYTES = 3 * 1024 * 1024;

function isText(bytes: Uint8Array) {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export async function attach(
  conversationId: string,
  name: string,
  bytes: Uint8Array,
  pages: Uint8Array[],
  bridge: EditorBridge,
): Promise<Attachment> {
  if (bytes.byteLength === 0) throw new Error(`${name} is empty.`);
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error(`${name} is larger than 200 MB.`);
  const id = randomUUID();
  const extension = extname(name).toLowerCase();
  const file = `${id}${/^\.[a-z0-9]+$/.test(extension) ? extension : ""}`;

  if (extension === ".pdf") {
    if (!pages.length) throw new Error(`${name} could not be read.`);
    const agentFiles = pages.map((_, index) => `${id}-page-${index + 1}.png`);
    await Promise.all([
      saveFile(conversationId, file, bytes),
      ...pages.map((page, index) => saveFile(conversationId, agentFiles[index] as string, page)),
    ]);
    return { id, name, kind: "pdf", file, agentFiles };
  }

  if (SHOWN_AS_IS.has(extension) && bytes.byteLength <= MAX_AS_IS_BYTES) {
    await saveFile(conversationId, file, bytes);
    return { id, name, kind: "image", file, agentFiles: [file] };
  }

  if (extension !== ".svg" && isText(bytes)) {
    if (bytes.byteLength > MAX_TEXT_BYTES) throw new Error(`${name} is larger than 200 KB. Attach a shorter text file.`);
    await saveFile(conversationId, file, bytes);
    return { id, name, kind: "text", file, agentFiles: [] };
  }

  const png = await bridge.decode(bytes).catch((error: Error) => {
    if (!bridge.running) throw error;
    throw new Error(`${name} is not a supported image, PDF or text file.`);
  });
  const preview = `${id}-preview.png`;
  await Promise.all([saveFile(conversationId, file, bytes), saveFile(conversationId, preview, png)]);
  return { id, name, kind: "image", file, agentFiles: [preview] };
}

function withUniqueNames(attachments: Attachment[]) {
  const used = new Set<string>();
  return attachments.map((attachment) => {
    let { name } = attachment;
    for (let copy = 2; used.has(name); copy++) name = `${attachment.name} (${copy})`;
    used.add(name);
    return { ...attachment, name };
  });
}

export async function composeInput(turn: ChatTurn): Promise<AgentInput> {
  const path = (file: string) => conversationFile(turn.conversationId, file);
  const attachments = withUniqueNames(turn.attachments).filter(({ id }) => turn.unsent.includes(id));
  const of = (kind: Attachment["kind"]) => attachments.filter((attachment) => attachment.kind === kind);
  const texts = await Promise.all(
    of("text").map(async ({ name, file }) => `<file name=${JSON.stringify(name)}>\n${await readFile(path(file), "utf8")}\n</file>`),
  );
  const sendsPages = !AGENTS[turn.agent].readsPdf;
  const images = [...of("image"), ...(sendsPages ? of("pdf") : [])].flatMap(({ agentFiles }) => agentFiles.map(path));
  const names = attachments.map(({ name }) => JSON.stringify(name)).join(", ");
  const context = turn.context;
  const project =
    turn.project &&
    `Project folder: ${JSON.stringify(turn.project.name)}. Look at it with the project tools before you design something for it.`;
  return {
    text: [turn.earlier, project, context?.summary, names && `Attached files: ${names}`, ...texts, turn.text].filter(Boolean).join("\n\n"),
    images: [...[context?.file, context?.surroundings].flatMap((file) => (file ? [path(file)] : [])), ...images],
    documents: sendsPages ? [] : of("pdf").map(({ file }) => path(file)),
  };
}

export function attachedImages({ conversationId, attachments }: ChatTurn) {
  return new Map(
    withUniqueNames(attachments).flatMap(({ name, kind, file: original, agentFiles }) =>
      (kind === "image" && PLACED_AS_IS.has(extname(original)) ? [original] : agentFiles).map(
        (file, index) => [kind === "pdf" ? `${name} page ${index + 1}` : name, conversationFile(conversationId, file)] as const,
      ),
    ),
  );
}
