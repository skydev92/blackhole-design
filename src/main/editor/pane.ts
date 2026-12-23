import { join } from "node:path";
import type { Bounds, EditorStatus } from "@shared/shell";
import { type BrowserWindow, ipcMain, nativeTheme, session, shell, type WebContents, WebContentsView } from "electron";
import type { EditorBridge } from "./bridge";
import { EDITOR_ORIGIN, serveEngine } from "./engine-files";

const PARTITION = "persist:editor";
const ALLOWED_PERMISSIONS = new Set(["clipboard-read", "clipboard-sanitized-write", "local-fonts"]);

export class EditorPane {
  private view: WebContentsView | undefined;
  private bounds: Bounds = { x: 0, y: 0, width: 0, height: 0 };
  status: EditorStatus = { kind: "loading" };

  constructor(
    private readonly window: BrowserWindow,
    private readonly bridge: EditorBridge,
    private readonly afterStop: () => string,
    private readonly onStatus: (status: EditorStatus) => void,
  ) {
    const editorSession = session.fromPartition(PARTITION);
    if (!editorSession.protocol.isProtocolHandled("figcraft")) serveEngine(editorSession);
    editorSession.setPermissionRequestHandler((_contents, permission, done) => done(ALLOWED_PERMISSIONS.has(permission)));
    ipcMain.on("editor:page-status", (event, status: EditorStatus) => {
      if (event.sender === this.view?.webContents) this.setStatus(status);
    });
    this.start();
  }

  start() {
    this.close();
    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        preload: join(import.meta.dirname, "../preload/editor.cjs"),
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    this.view = view;
    view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#262626" : "#eceef2");
    view.setBounds(this.bounds);
    const { webContents } = view;
    webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://")) void shell.openExternal(url);
      return { action: "deny" };
    });
    webContents.on("will-navigate", (event) => {
      if (!event.url.startsWith(`${EDITOR_ORIGIN}/`)) event.preventDefault();
    });
    webContents.on("render-process-gone", (_event, details) => {
      if (view === this.view) this.stopped(`The editor process ended (${details.reason}).`);
    });
    webContents.on("did-fail-load", (_event, _code, description, _url, isMainFrame) => {
      if (isMainFrame && view === this.view) this.stopped(`The editor could not load (${description}).`);
    });
    this.window.contentView.addChildView(view);
    this.setStatus({ kind: "loading" });
    void webContents.loadURL(`${EDITOR_ORIGIN}/`).catch(() => undefined);
  }

  setBounds(bounds: Bounds) {
    this.bounds = bounds;
    this.view?.setBounds(bounds);
  }

  get focused() {
    return this.view?.webContents.isFocused() ?? false;
  }

  focus() {
    this.view?.webContents.focus();
  }

  owns(contents: WebContents) {
    return contents === this.view?.webContents;
  }

  private stopped(reason: string) {
    this.setStatus({ kind: "stopped", reason: `${reason} ${this.afterStop()}` });
  }

  private setStatus(status: EditorStatus) {
    this.status = status;
    if (status.kind === "ready" && this.view) this.bridge.attach(this.view.webContents);
    else this.bridge.detach("The editor stopped.");
    this.view?.setVisible(status.kind === "ready");
    this.onStatus(status);
  }

  private close() {
    if (!this.view) return;
    this.window.contentView.removeChildView(this.view);
    this.view.webContents.close();
    this.view = undefined;
  }
}
