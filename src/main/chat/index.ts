import { randomUUID } from "node:crypto";
import { copyFile, readFile } from "node:fs/promises";
import { extname } from "node:path";
import type { AgentEvent } from "@shared/agent";
import type { Attachment, ChatEvent, ChatTurn, ContextRequest, Conversation, MessageContext } from "@shared/chat";
import { type BrowserWindow, dialog, ipcMain } from "electron";
import { Agents } from "../agents";
import type { EditorBridge } from "../editor/bridge";
import { startToolServer } from "../tools/server";
import { attach, composeInput } from "./attachments";
import { captureContext, settle } from "./context";
import {
  conversationFile,
  listConversations,
  loadConversation,
  removeConversation,
  removeFiles,
  saveConversation,
  saveFile,
  serveConversationFiles,
  sweepFiles,
} from "./store";

export function serveChat(window: BrowserWindow, bridge: EditorBridge, publish: (turnId: string, event: ChatEvent) => void) {
  let current: string | undefined;
  let capture: AbortController | undefined;
  const agents = new Agents(startToolServer(() => []));
  serveConversationFiles();
  const swept = sweepFiles();

  const keepImage = async (conversationId: string, path: string) => {
    const file = `${randomUUID()}${extname(path)}`;
    await saveFile(conversationId, file, await readFile(path));
    return file;
  };

  const reply = async (turn: ChatTurn) => {
    let queue = Promise.resolve();
    const send = (event: ChatEvent) => publish(turn.turnId, event);
    const deliver = async (event: AgentEvent) => {
      if (event.type !== "image") return send(event);
      try {
        send({ ...event, path: await keepImage(turn.conversationId, event.path) });
      } catch (error) {
        const text = `An image was created but could not be kept. ${(error as Error).message}`;
        send({ type: "message", messageId: `${event.imageId}-error`, text });
      }
    };
    const { turnId, agent, sessionId, model } = turn;
    await agents.run({ turnId, agent, sessionId, model, input: composeInput(turn) }, (event) => {
      queue = queue.then(() => deliver(event));
    });
    await queue;
  };

  const start = async (turn: ChatTurn) => {
    if (current)
      return publish(turn.turnId, { type: "end", outcome: "failed", reason: "other", message: "Another chat is still working." });
    current = turn.turnId;
    await reply(turn).finally(() => {
      current = undefined;
    });
  };

  ipcMain.handle("chat:list", listConversations);
  ipcMain.handle("chat:load", (_event, id: string) => loadConversation(id));
  ipcMain.handle("chat:save", (_event, conversation: Conversation) => saveConversation(conversation));
  ipcMain.handle("chat:remove", (_event, id: string) => removeConversation(id));
  ipcMain.handle("chat:attach", async (_event, id: string, name: string, bytes: Uint8Array, pages: Uint8Array[]) => {
    await swept;
    return attach(id, name, bytes, pages, bridge);
  });
  ipcMain.handle("chat:discard", (_event, id: string, { file, agentFiles }: Attachment) => removeFiles(id, [file, ...agentFiles]));
  ipcMain.handle("chat:capture-context", async (_event, id: string, about: ContextRequest) => {
    capture?.abort();
    capture = new AbortController();
    const { signal } = capture;
    await swept;
    const document = await settle(bridge, about, signal);
    return captureContext(id, bridge, document, signal);
  });
  ipcMain.handle("chat:show-context", async (_event, context: MessageContext) => void (await settle(bridge, context)));
  ipcMain.on("chat:cancel-capture", () => capture?.abort());
  ipcMain.handle("chat:open-image", async (_event, id: string, file: string) => {
    await bridge.open("Created image.png", await readFile(conversationFile(id, file)));
  });
  ipcMain.handle("chat:save-image", async (_event, id: string, file: string) => {
    const { filePath } = await dialog.showSaveDialog(window, { defaultPath: `Created image${extname(file)}` });
    if (filePath) await copyFile(conversationFile(id, file), filePath);
  });
  ipcMain.on("chat:send", (_event, turn: ChatTurn) => void start(turn));
  ipcMain.on("chat:stop", (_event, turnId: string) => agents.stop(turnId));

  return agents;
}
