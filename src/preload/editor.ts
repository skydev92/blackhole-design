import type { EditorServe } from "@shared/editor";
import type { EditorStatus } from "@shared/shell";
import { contextBridge, ipcRenderer } from "electron";

let served = false;

contextBridge.exposeInMainWorld("editorHost", {
  ask: () => ipcRenderer.send("editor:ask"),
  publishState: (state: object) => ipcRenderer.send("editor:state", state),
  files: {
    read: (path: string) => ipcRenderer.sendSync("files:read", path),
    write: (path: string, bytes: Uint8Array) => ipcRenderer.sendSync("files:write", path, bytes),
    writeNew: (path: string, bytes: Uint8Array) => ipcRenderer.sendSync("files:writeNew", path, bytes),
    unused: (path: string) => ipcRenderer.sendSync("files:unused", path),
    stamp: (path: string) => ipcRenderer.sendSync("files:stamp", path),
    pickPaths: (extensions: string[]) => ipcRenderer.invoke("files:pick-paths", extensions),
    pickContents: (extensions: string[], many: boolean) => ipcRenderer.invoke("files:pick-contents", extensions, many),
    pickSave: (suggested: string) => ipcRenderer.invoke("files:pick-save", suggested),
    listRecovery: () => ipcRenderer.sendSync("files:list-recovery"),
    readRecovery: (key: string, path: string) => ipcRenderer.sendSync("files:read-recovery", key, path),
    keepRecovery: (key: string) => ipcRenderer.sendSync("files:keep-recovery", key),
    storeRecovery: (key: string, path: string, piece: Uint8Array, start: number, last: boolean) =>
      ipcRenderer.invoke("files:store-recovery", key, path, piece, start, last),
    saveRecovery: (key: string, info: string, manifest: Uint8Array, paths: string[]) =>
      ipcRenderer.invoke("files:save-recovery", key, info, manifest, paths),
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
  if (!document.getElementById("photocraft_canvas"))
    return { kind: "stopped", reason: "The editor files are missing or damaged. Install the app again." };
  const stopped = document.getElementById("photocraft_stopped");
  if (stopped && !stopped.hidden) {
    const detail = document.getElementById("photocraft_stopped_detail")?.textContent?.trim() || "It ran into a problem.";
    return { kind: "stopped", reason: detail };
  }
  return document.getElementById("photocraft_loading") || !served ? { kind: "loading" } : { kind: "ready" };
}

let last = "";

function report() {
  const status = readStatus();
  const key = JSON.stringify(status);
  if (key === last) return;
  last = key;
  ipcRenderer.send("editor:page-status", status);
}

window.addEventListener("DOMContentLoaded", () => {
  if (document.documentElement.dataset.started === undefined) document.getElementById("photocraft_canvas")?.remove();
  new MutationObserver(report).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  report();
});
