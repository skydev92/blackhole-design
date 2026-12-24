import type { AgentApi } from "@shared/agent";
import type { ChatApi } from "@shared/chat";
import type { EditorApi } from "@shared/editor";
import type { ChatAppsApi } from "@shared/outside";
import type { ShellApi } from "@shared/shell";
import { contextBridge, type IpcRendererEvent, ipcRenderer } from "electron";

function subscribe<T extends unknown[]>(channel: string, listener: (...args: T) => void) {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]) => listener(...(args as T));
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.off(channel, handler);
  };
}

const api: ShellApi = {
  platform: process.platform,
  version: ipcRenderer.sendSync("shell:version"),
  getPreferences: () => ipcRenderer.invoke("preferences:get"),
  setPreferences: (change) => ipcRenderer.send("preferences:set", change),
  onOpenSettings: (listener) => subscribe("settings:open", listener),
  onFocus: (listener) => subscribe("shell:focus", listener),
  showLicences: () => ipcRenderer.send("shell:licences"),
  getLayout: () => ipcRenderer.invoke("layout:get"),
  setLayout: (layout) => ipcRenderer.send("layout:set", layout),
  setEditorBounds: (bounds) => ipcRenderer.send("editor:bounds", bounds),
  getEditorStatus: () => ipcRenderer.invoke("editor:status"),
  onEditorStatus: (listener) => subscribe("editor:status", listener),
  onToggleChat: (listener) => subscribe("chat:toggle", listener),
  restartEditor: () => ipcRenderer.send("editor:restart"),
};

const agents: AgentApi = {
  probe: (agent) => ipcRenderer.invoke("agent:probe", agent),
  prepare: (agent) => ipcRenderer.invoke("agent:prepare", agent),
  connect: (agent, step) => ipcRenderer.invoke("agent:connect", agent, step),
};

const chat: ChatApi = {
  list: () => ipcRenderer.invoke("chat:list"),
  load: (id) => ipcRenderer.invoke("chat:load", id),
  save: (conversation) => ipcRenderer.invoke("chat:save", conversation),
  remove: (id) => ipcRenderer.invoke("chat:remove", id),
  attach: (conversationId, name, bytes, pdfPages) => ipcRenderer.invoke("chat:attach", conversationId, name, bytes, pdfPages),
  discard: (conversationId, attachment) => ipcRenderer.invoke("chat:discard", conversationId, attachment),
  captureContext: (conversationId, about) => ipcRenderer.invoke("chat:capture-context", conversationId, about),
  cancelCapture: () => ipcRenderer.send("chat:cancel-capture"),
  chooseProject: () => ipcRenderer.invoke("chat:choose-project"),
  showContext: (context) => ipcRenderer.invoke("chat:show-context", context),
  saveImage: (conversationId, file) => ipcRenderer.invoke("chat:save-image", conversationId, file),
  addImage: (conversationId, file) => ipcRenderer.invoke("chat:add-image", conversationId, file),
  onAsk: (listener) => subscribe("chat:ask", listener),
  onFocus: (listener) => subscribe("chat:focus", listener),
  send: (turn) => ipcRenderer.send("chat:send", turn),
  stop: (turnId) => ipcRenderer.send("chat:stop", turnId),
  onEvent: (listener) => subscribe("chat:event", listener),
};

const chatApps: ChatAppsApi = {
  list: () => ipcRenderer.invoke("chat-apps:list"),
  connect: (agent) => ipcRenderer.invoke("chat-apps:connect", agent),
  disconnect: (agent) => ipcRenderer.invoke("chat-apps:disconnect", agent),
  setAsks: (agent, asks) => ipcRenderer.invoke("chat-apps:set-asks", agent, asks),
  saveZip: (agent) => ipcRenderer.invoke("chat-apps:save-zip", agent),
  getState: () => ipcRenderer.invoke("outside:get-state"),
  onState: (listener) => subscribe("outside:state", listener),
  answer: (question, allowed) => ipcRenderer.send("outside:answer", question, allowed),
  stop: (session) => ipcRenderer.send("outside:stop", session),
  resume: (session) => ipcRenderer.send("outside:resume", session),
  dismiss: (id) => ipcRenderer.send("outside:dismiss", id),
};

const editor: EditorApi = {
  getState: () => ipcRenderer.invoke("editor:get-state"),
  onState: (listener) => subscribe("editor:state-changed", listener),
  thumbnail: () => ipcRenderer.invoke("editor:thumbnail"),
  setArea: (change) => ipcRenderer.invoke("editor:set-area", change),
  showLayers: (documentKey, layers) => ipcRenderer.invoke("editor:show-layers", documentKey, layers),
  goToRevision: (documentKey, from, to) => ipcRenderer.invoke("editor:go-to", documentKey, from, to),
  holdUnsaved: (documentKey, held) => ipcRenderer.invoke("editor:hold", documentKey, held),
};

contextBridge.exposeInMainWorld("editor", editor);
contextBridge.exposeInMainWorld("shell", api);
contextBridge.exposeInMainWorld("agents", agents);
contextBridge.exposeInMainWorld("chat", chat);
contextBridge.exposeInMainWorld("chatApps", chatApps);
