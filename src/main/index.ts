import { statSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Area, documentInFront, type LayerId } from "@shared/editor";
import type { Bounds, Layout, Preferences } from "@shared/shell";
import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from "electron";
import { applyTheme, followTheme, matchEditorTheme, windowColors } from "./appearance";
import { serveChat } from "./chat";
import { thumbnail } from "./chat/context";
import { EditorBridge } from "./editor/bridge";
import { engineDir } from "./editor/engine-files";
import { EditorPane } from "./editor/pane";
import { serveFiles } from "./files";
import { clearRecovery, disownRecovery, hasRecovery, ownsRecovery } from "./files/recovery";
import { installMenu } from "./menu";
import { parseLayout, parsePreferences, settings, updateSettings } from "./settings";
import { checkForUpdates } from "./updates";

app.setName("Blackhole Design");

protocol.registerSchemesAsPrivileged([
  { scheme: "chat-file", privileges: { standard: true, secure: true } },
  { scheme: "figcraft", privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
]);

const ROOMY_WIDTH = 1600;

let window: BrowserWindow | undefined;
let openFiles: (paths: string[]) => void = (paths) => waitingFiles.push(...paths);
const waitingFiles: string[] = [];

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const filesIn = (args: string[], folder: string) =>
  args
    .slice(1)
    .filter((arg) => !arg.startsWith("-"))
    .map((arg) => resolve(folder, arg))
    .filter(isFile);

function openWindow() {
  const saved = settings().window;
  const win = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: "Blackhole Design",
    ...windowColors(),
    titleBarStyle: "hidden",
    trafficLightPosition: { x: 14, y: 13 },
    webPreferences: { preload: join(import.meta.dirname, "../preload/shell.cjs"), sandbox: true },
  });
  window = win;
  if (saved.maximized) win.maximize();

  const send = (channel: string, ...args: unknown[]) => {
    if (!win.isDestroyed()) win.webContents.send(channel, ...args);
  };
  const bridge = new EditorBridge();
  const afterStop = () => (hasRecovery() ? "Restart it to bring back your last recovery copy." : "Changes since your last save are lost.");
  const editor = new EditorPane(win, bridge, afterStop, (status) => {
    send("editor:status", status);
    if (status.kind === "loading") disownRecovery();
    if (status.kind !== "ready") return;
    matchEditorTheme(bridge);
    const [width = 0] = win.getContentSize();
    if (width < ROOMY_WIDTH && settings().layout.chatOpen) void bridge.closeLayers().catch(() => undefined);
    void files.openWaiting();
  });
  followTheme(win, bridge);
  const files = serveFiles(win, bridge, (contents) => editor.owns(contents));
  openFiles = files.open;
  files.open(waitingFiles);
  const agents = serveChat(win, bridge, (turnId, event) => send("chat:event", turnId, event));

  ipcMain.on("shell:version", (event) => {
    event.returnValue = app.getVersion();
  });
  ipcMain.on("shell:licences", () => void shell.openPath(join(engineDir(), "licenses")));
  ipcMain.handle("preferences:get", () => ({ theme: settings().theme, welcomed: settings().welcomed }));
  ipcMain.on("preferences:set", (_event, change: Partial<Preferences>) => {
    updateSettings(parsePreferences(change));
    applyTheme();
  });
  win.on("focus", () => send("shell:focus"));
  ipcMain.handle("layout:get", () => settings().layout);
  ipcMain.on("layout:set", (_event, layout: Layout) => updateSettings({ layout: parseLayout(layout) }));
  ipcMain.on("editor:bounds", (_event, bounds: Bounds) => editor.setBounds(bounds));
  ipcMain.handle("editor:status", () => editor.status);
  ipcMain.on("editor:restart", () => editor.start());
  bridge.on("state", (state) => send("editor:state-changed", state));
  ipcMain.handle("editor:get-state", () => bridge.state);
  ipcMain.handle("editor:thumbnail", () => thumbnail(bridge));
  ipcMain.handle("editor:set-area", (_event, change: { drawing?: boolean; area?: Area }) => {
    if (change.drawing) editor.focus();
    return bridge.setArea(change);
  });
  ipcMain.handle("editor:show-layers", async (_event, documentKey: string, layers: LayerId[]) => {
    const document = documentInFront(bridge.state);
    if (document?.key !== documentKey) throw new Error("That design is not in front.");
    const { error } = await bridge.change(document, "select.set", { ids: layers });
    if (error !== undefined) throw new Error(error);
    await bridge.run("view.zoomSelection");
  });
  ipcMain.handle("editor:go-to", (_event, documentKey: string, from: number, to: number) => bridge.goTo(documentKey, from, to));
  ipcMain.handle("editor:hold", (_event, documentKey: string, held: boolean) => bridge.hold(documentKey, held));
  const focusChat = (channel: "chat:ask" | "chat:focus") => {
    win.webContents.focus();
    send(channel);
  };
  ipcMain.on("editor:ask", () => focusChat("chat:ask"));
  installMenu({
    ask: () => focusChat("chat:ask"),
    toggleChat: () => send("chat:toggle"),
    switchPane: () => (win.webContents.isFocused() ? editor.focus() : focusChat("chat:focus")),
    open: () => void files.choose(),
    openSettings: () => {
      win.webContents.focus();
      send("settings:open");
    },
  });

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.once("ready-to-show", () => win.show());
  let leaving = false;
  const mayLose = async (unsaved: string[]) => {
    const names = unsaved.length === 1 ? `“${unsaved[0]}” has` : `${unsaved.length} documents have`;
    const { response } = await dialog.showMessageBox(win, {
      type: "warning",
      message: `${names} changes you have not saved.`,
      detail: "They are lost if you close now.",
      buttons: ["Keep Editing", "Close Without Saving"],
      defaultId: 0,
      cancelId: 0,
    });
    return response === 1;
  };
  win.on("close", async (event) => {
    if (leaving) return;
    const { width, height } = win.getNormalBounds();
    updateSettings({ window: { width, height, maximized: win.isMaximized() } });
    const { unsaved } = bridge.state;
    const ready = editor.status.kind === "ready";
    if (!unsaved.length && !(ready && ownsRecovery())) return;
    event.preventDefault();
    if (unsaved.length && !(await mayLose(unsaved))) return;
    leaving = true;
    if (ready) await clearRecovery().catch(() => undefined);
    win.close();
  });
  win.on("closed", () => {
    agents.dispose();
    app.quit();
  });

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(import.meta.dirname, "../renderer/index.html"));
}

if (process.platform === "win32") app.setAppUserModelId("com.skydev92.blackhole-design");
if (app.requestSingleInstanceLock()) {
  app.on("open-file", (event, path) => {
    event.preventDefault();
    openFiles([path]);
  });
  app.on("second-instance", (_event, args, folder) => {
    openFiles(filesIn(args, folder));
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  applyTheme();
  openFiles(filesIn(process.argv, process.cwd()));
  void app.whenReady().then(() => {
    openWindow();
    checkForUpdates();
  });
} else {
  app.quit();
}
