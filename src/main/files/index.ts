import { basename, join } from "node:path";
import { app, type BrowserWindow, dialog, type FileFilter, ipcMain, shell, type WebContents } from "electron";
import type { EditorBridge } from "../editor/bridge";
import {
  allowFile,
  allowFolder,
  allowTarget,
  expectedAt,
  isLink,
  keepRecentFiles,
  reachable,
  readDocument,
  readLibrary,
  recentFiles,
  statDocument,
  writeDocument,
  writeForJob,
} from "./disk";
import {
  discardRecovery,
  failRecovery,
  heldRecovery,
  incompleteRecovery,
  keepRecovery,
  listRecovery,
  readRecovery,
  releaseRecovery,
  saveRecovery,
  storeRecovery,
  trustReopened,
} from "./recovery";

const failure = (error: unknown) => {
  const { message, code } = error as NodeJS.ErrnoException;
  return { error: message.replace(/^E[A-Z]+: /, ""), missing: code === "ENOENT" };
};

const UNREADABLE = new Set(["tif", "tiff", "heic", "heif", "avif", "sketch", "penpot"]);

const filters = (extensions: string[]): FileFilter[] => (extensions.length ? [{ name: "Supported files", extensions }] : []);

export function serveFiles(window: BrowserWindow, bridge: EditorBridge, isEditor: (contents: WebContents) => boolean) {
  const reply = (channel: string, work: (...args: never[]) => unknown) =>
    ipcMain.on(channel, async (event, ...args) => {
      try {
        if (!isEditor(event.sender)) throw new Error("Not available.");
        event.returnValue = (await work(...(args as never[]))) ?? {};
      } catch (error) {
        event.returnValue = failure(error);
      }
    });
  const answer = (channel: string, work: (...args: never[]) => Promise<unknown>) =>
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isEditor(event.sender)) return failure(new Error("Not available."));
      return work(...(args as never[])).catch(failure);
    });

  const askToReplace = async (file: string, folder: string) => {
    const { response } = await dialog.showMessageBox(window, {
      type: "warning",
      message: `“${folder}” already has a file named “${file}”.`,
      detail: "Exporting replaces every file in this folder that has the same name as an exported one.",
      buttons: ["Replace", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    return response === 0;
  };

  reply("files:read", readDocument);
  reply("files:read-library", readLibrary);
  reply("files:write", async (path: string, bytes: Uint8Array, was: [number, number] | null, job?: string) =>
    job === undefined ? writeDocument(path, bytes, await expectedAt(path, was, askToReplace)) : writeForJob(path, bytes, job),
  );
  reply("files:stat", statDocument);
  reply("files:may-revert", async (name: string) => {
    const { response } = await dialog.showMessageBox(window, {
      type: "warning",
      message: `Go back to the saved version of “${name}”?`,
      detail: "Changes since the last save are lost, also those on its branches. You cannot undo this.",
      buttons: ["Revert", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) throw new Error("The design stays as it is.");
  });
  reply("files:recents", () => recentFiles());
  reply("files:keep-recents", (paths: string[]) => keepRecentFiles(paths));
  reply("files:reveal", (path: string) => shell.showItemInFolder(reachable(path)));
  reply("files:list-recovery", async () => JSON.stringify(await listRecovery()));
  reply("files:read-recovery", (key: string, part: string) => readRecovery(key, part));
  reply("files:keep-recovery", (key: string) => keepRecovery(key));
  reply("files:discard-recovery", (key: string) => void discardRecovery(key).catch(() => undefined));
  reply("files:fail-recovery", (key: string) => failRecovery(key));
  reply("files:tell-incomplete", (key: string) => {
    const name = incompleteRecovery(key);
    void dialog.showMessageBox(window, {
      type: "warning",
      message: `Some pictures in “${name}” could not be brought back.`,
      detail: "The design opens without them as a new file, so that your saved file stays as it is.",
    });
  });
  reply("files:store-recovery-now", storeRecovery);
  reply("files:save-recovery-now", saveRecovery);
  answer("files:store-recovery", (key: string, hash: string, piece: Uint8Array, start: number, last: boolean) =>
    storeRecovery(key, hash, piece, start, last),
  );
  answer("files:save-recovery", (key: string, info: string, document: Uint8Array, hashes: string[]) =>
    saveRecovery(key, info, document, hashes),
  );
  answer("files:pick-open", async (extensions: string[], many: boolean) => {
    const { filePaths } = await dialog.showOpenDialog(window, {
      filters: filters(extensions.filter((extension) => !UNREADABLE.has(extension))),
      properties: many ? ["openFile", "multiSelections"] : ["openFile"],
    });
    return filePaths.length ? filePaths.map(allowFile) : null;
  });
  answer("files:pick-save", async (suggested: string, extensions: string[]) => {
    const defaultPath = join(app.getPath("documents"), suggested.split(/[\\/]/).pop() ?? "");
    const { filePath } = await dialog.showSaveDialog(window, { defaultPath, filters: filters(extensions) });
    if (!filePath) return null;
    if (!isLink(filePath)) return allowTarget(filePath);
    await dialog.showMessageBox(window, {
      type: "warning",
      message: `“${basename(filePath)}” is a link to another file.`,
      detail: "Choose another name, so that the other file stays as it is.",
    });
    return null;
  });
  answer("files:pick-folder", async () => {
    const { filePaths } = await dialog.showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] });
    return filePaths[0] ? allowFolder(filePaths[0]) : null;
  });

  let waiting: string[] = [];
  let asking = false;
  const openWaiting = async () => {
    const paths = waiting;
    waiting = [];
    for (const path of paths) await bridge.openFile(allowFile(path)).catch((error: Error) => console.error(error.message));
  };
  const open = (paths: string[]) => {
    waiting.push(...paths);
    if (bridge.running && !asking) void openWaiting();
  };
  ipcMain.on("files:drop", (event, paths: string[]) => {
    if (isEditor(event.sender)) open(paths);
  });

  let settled = false;
  const deferred = new Set<string>();
  const askAboutHeld = async () => {
    let again = false;
    for (const { key, name } of heldRecovery()) {
      if (deferred.has(key)) continue;
      const { response } = await dialog.showMessageBox(window, {
        type: "warning",
        message: `“${name}” could not be brought back.`,
        detail: "The recovery copy is still on this computer. You can try to open it again.",
        buttons: ["Try Again", "Not Now", "Delete the Copy"],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) await releaseRecovery(key);
      if (response === 1) deferred.add(key);
      if (response === 2) await discardRecovery(key);
      again ||= response === 0;
    }
    return again;
  };

  return {
    open,
    settled: () => settled,
    async ready(restart: () => void) {
      settled = false;
      if (asking) return;
      asking = true;
      const again = await askAboutHeld().finally(() => {
        asking = false;
      });
      if (!again) {
        await openWaiting();
        settled = true;
        return;
      }
      await trustReopened();
      restart();
    },
  };
}
