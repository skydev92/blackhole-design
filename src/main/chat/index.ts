import { randomUUID } from "node:crypto";
import { copyFile, readFile } from "node:fs/promises";
import { extname } from "node:path";
import { AGENT_IDS, AGENTS, type AgentEvent } from "@shared/agent";
import type { Attachment, ChatEvent, ChatTurn, ContextRequest, Conversation, MessageContext } from "@shared/chat";
import { documentInFront, type EditorDocument } from "@shared/editor";
import { type BrowserWindow, dialog, ipcMain } from "electron";
import { Agents } from "../agents";
import type { EditorBridge } from "../editor/bridge";
import { settings, updateSettings } from "../settings";
import type { Desk, Worker } from "../tools/desk";
import { EditTurn } from "../tools/edit-turn";
import { codexOffer, editorTools } from "../tools/editor-tools";
import { ProjectFolder, projectOf, projectTools } from "../tools/project-tools";
import { startToolServer } from "../tools/server";
import { attach, attachedImages, composeInput } from "./attachments";
import { captureContext, settle } from "./context";
import {
  agentFolder,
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

const WORKER: Worker = { name: "The chat in Blackhole Design", yields: () => false };

export function serveChat(window: BrowserWindow, bridge: EditorBridge, desk: Desk, publish: (turnId: string, event: ChatEvent) => void) {
  let current: EditTurn | undefined;
  let project: ProjectFolder | undefined;
  let capture: AbortController | undefined;
  let captured = new Map<string, EditorDocument>();
  const tools = (path: string) => {
    const turn = current?.toolPath === path ? current : undefined;
    const shared = [...editorTools(bridge, turn), ...projectTools(bridge, turn, project)];
    const agent = AGENT_IDS.find((id) => path.startsWith(`/${id}/`));
    return agent && !AGENTS[agent].createsImages ? [...shared, codexOffer(turn)] : shared;
  };
  const agents = new Agents(startToolServer(tools));
  serveConversationFiles();
  const swept = sweepFiles();

  const keepImage = async (conversationId: string, path: string) => {
    const file = `${randomUUID()}${extname(path)}`;
    await saveFile(conversationId, file, await readFile(path));
    return file;
  };

  const reply = async (turn: ChatTurn, edits: EditTurn) => {
    let queue = Promise.resolve();
    const created = new Map<string, string>();
    const send = (event: ChatEvent) => publish(turn.turnId, event);
    const deliver = async (event: AgentEvent) => {
      if (event.type === "image") {
        try {
          return send({ ...event, path: await keepImage(turn.conversationId, event.path) });
        } catch (error) {
          const text = `An image was created but could not be kept. ${(error as Error).message}`;
          return send({ type: "lost", imageId: event.imageId, text });
        }
      }
      if (event.type === "end") {
        for (const edit of await edits.finish()) send({ type: "edit", edit });
        for (const name of await edits.placedImages()) {
          const imageId = created.get(name);
          if (imageId) send({ type: "placed", imageId });
        }
        if (edits.codexRequest) send({ type: "offer", request: edits.codexRequest });
      }
      send(event);
    };
    const { turnId, agent, sessionId, model } = turn;
    const bindTools = (path: string) => {
      edits.toolPath = path;
    };
    const folder = agentFolder(turn.conversationId, agent);
    await agents.run({ turnId, agent, sessionId, model, folder, input: composeInput(turn), bindTools }, (event) => {
      if (event.type === "image") {
        const name = `created-${created.size + 1}`;
        created.set(name, event.imageId);
        edits.addImage(name, event.path);
      }
      queue = queue.then(() => deliver(event));
    });
    await queue;
  };

  const start = async (turn: ChatTurn) => {
    const refuse = (message: string) => publish(turn.turnId, { type: "end", outcome: "failed", reason: "other", message });
    if (current) return refuse("Another chat is still working.");
    const busy = desk.take(WORKER);
    if (busy) return refuse(`${busy} is working on a design now. Wait until it is done, or stop it at the top of the chat.`);
    const seen = captured.get(turn.context?.summary ?? "") ?? documentInFront(bridge.state);
    const chosen = turn.project && settings().projects.includes(turn.project.path) ? turn.project.path : undefined;
    project = chosen === undefined ? undefined : new ProjectFolder(chosen);
    current = new EditTurn(turn.turnId, bridge, attachedImages(turn), turn.context, seen, !turn.context, async (png) => {
      const file = `${randomUUID()}.png`;
      await saveFile(turn.conversationId, file, png);
      return file;
    });
    await reply(turn, current).finally(() => {
      current = undefined;
      desk.release(WORKER);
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
    const context = await captureContext(id, bridge, document, about.area, signal);
    captured = new Map([[context.summary, document]]);
    return context;
  });
  ipcMain.handle("chat:show-context", async (_event, context: MessageContext) => void (await settle(bridge, context)));
  ipcMain.handle("chat:choose-project", async () => {
    const { filePaths } = await dialog.showOpenDialog(window, { properties: ["openDirectory"], buttonLabel: "Use This Folder" });
    if (!filePaths[0]) return null;
    const project = await projectOf(filePaths[0]);
    updateSettings({ projects: [project.path, ...settings().projects.filter((known) => known !== project.path)] });
    return project;
  });
  ipcMain.on("chat:cancel-capture", () => capture?.abort());
  ipcMain.handle("chat:add-image", async (_event, id: string, file: string) => {
    const document = documentInFront(bridge.state);
    const bytes = await readFile(conversationFile(id, file));
    if (!document) return bridge.open("Created image.png", bytes);
    const finished = await bridge.finishEdit(document.key);
    if (finished.error !== undefined) throw new Error(finished.error);
    if (finished.document?.page.id !== document.page.id) throw new Error("The design moved to another page just then. Try again.");
    const { error } = await bridge.placeImage(finished.document ?? null, bytes, { name: "Created image" });
    if (error !== undefined) throw new Error(error);
  });
  ipcMain.handle("chat:save-image", async (_event, id: string, file: string) => {
    const { filePath } = await dialog.showSaveDialog(window, { defaultPath: `Created image${extname(file)}` });
    if (filePath) await copyFile(conversationFile(id, file), filePath);
  });
  ipcMain.on("chat:send", (_event, turn: ChatTurn) => void start(turn));
  ipcMain.on("chat:stop", (_event, turnId: string) => {
    if (current?.turnId === turnId) current.stop();
    agents.stop(turnId);
  });

  return agents;
}
