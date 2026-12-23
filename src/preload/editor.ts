import type { EditorServe } from "@shared/editor";
import type { EditorStatus } from "@shared/shell";
import { contextBridge, ipcRenderer, webUtils } from "electron";

let served = false;

contextBridge.exposeInMainWorld("editorHost", {
  ask: () => ipcRenderer.send("editor:ask"),
  publishArea: (state: object) => ipcRenderer.send("editor:area", state),
  publishState: (state: object) => ipcRenderer.send("editor:state", state),
  files: {
    read: (path: string, limit: number, job?: string) => ipcRenderer.sendSync("files:read", path, limit, job),
    readLibrary: (path: string, limit: number, job?: string) => ipcRenderer.sendSync("files:read-library", path, limit, job),
    write: (path: string, bytes: Uint8Array, was: [number, number] | null, job?: string) =>
      ipcRenderer.sendSync("files:write", path, bytes, was, job),
    stat: (path: string, job?: string) => ipcRenderer.sendSync("files:stat", path, job),
    recents: () => ipcRenderer.sendSync("files:recents"),
    keepRecents: (paths: string[]) => ipcRenderer.sendSync("files:keep-recents", paths),
    reveal: (path: string) => ipcRenderer.sendSync("files:reveal", path),
    pickOpen: (extensions: string[], many: boolean) => ipcRenderer.invoke("files:pick-open", extensions, many),
    pickSave: (suggested: string, extensions: string[]) => ipcRenderer.invoke("files:pick-save", suggested, extensions),
    mayRevert: (name: string) => ipcRenderer.sendSync("files:may-revert", name),
    pickFolder: () => ipcRenderer.invoke("files:pick-folder"),
    listRecovery: () => ipcRenderer.sendSync("files:list-recovery"),
    readRecovery: (key: string, part: string) => ipcRenderer.sendSync("files:read-recovery", key, part),
    keepRecovery: (key: string) => ipcRenderer.sendSync("files:keep-recovery", key),
    failRecovery: (key: string) => ipcRenderer.sendSync("files:fail-recovery", key),
    tellIncomplete: (key: string) => ipcRenderer.sendSync("files:tell-incomplete", key),
    storeRecoveryNow: (key: string, hash: string, piece: Uint8Array, start: number, last: boolean) =>
      ipcRenderer.sendSync("files:store-recovery-now", key, hash, piece, start, last),
    saveRecoveryNow: (key: string, info: string, document: Uint8Array, hashes: string[]) =>
      ipcRenderer.sendSync("files:save-recovery-now", key, info, document, hashes),
    storeRecovery: (key: string, hash: string, piece: Uint8Array, start: number, last: boolean) =>
      ipcRenderer.invoke("files:store-recovery", key, hash, piece, start, last),
    saveRecovery: (key: string, info: string, document: Uint8Array, hashes: string[]) =>
      ipcRenderer.invoke("files:save-recovery", key, info, document, hashes),
    discardRecovery: (key: string) => ipcRenderer.sendSync("files:discard-recovery", key),
  },
  serve: (answer: EditorServe) => {
    if (served) return;
    served = true;
    ipcRenderer.on("editor:call", async (_event, id: number, method: string, params: object, bytes?: Uint8Array) => {
      const reply = await answer(method, params, bytes).catch((error: Error) => ({ error: error.message }));
      ipcRenderer.send("editor:reply", id, reply);
    });
    report();
  },
});

function readStatus(): EditorStatus {
  const stopped = document.getElementById("figcraft_stopped");
  if (stopped) return { kind: "stopped", reason: stopped.textContent?.trim() || "It ran into a problem." };
  if (!document.getElementById("figcraft_canvas"))
    return { kind: "stopped", reason: "The editor files are missing or damaged. Install the app again." };
  return document.getElementById("figcraft_loading") || !served ? { kind: "loading" } : { kind: "ready" };
}

let last = "";

function report() {
  const status = readStatus();
  const key = JSON.stringify(status);
  if (key === last) return;
  last = key;
  ipcRenderer.send("editor:page-status", status);
}

window.addEventListener(
  "drop",
  (event) => {
    const files = [...(event.dataTransfer?.files ?? [])];
    if (!files.length || !files.every(({ name }) => /\.figcraft$/i.test(name))) return;
    const paths = files.map((file) => webUtils.getPathForFile(file));
    if (!paths.every(Boolean)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    ipcRenderer.send("files:drop", paths);
    event.target?.dispatchEvent(new DragEvent("dragleave", { bubbles: true }));
  },
  { capture: true },
);

window.addEventListener("DOMContentLoaded", () => {
  if (document.documentElement.dataset.started === undefined) document.getElementById("figcraft_canvas")?.remove();
  new MutationObserver(report).observe(document.body, { childList: true, subtree: true });
  report();
});
