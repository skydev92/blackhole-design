import { readFile, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { app, type BrowserWindow, dialog, type FileFilter, ipcMain, type WebContents } from "electron";
import type { EditorBridge } from "../editor/bridge";
import { allowFile, allowSave, readDocument, stampOf, unusedPath, writeDocument, writeNewDocument } from "./disk";
import { discardRecovery, keepRecovery, listRecovery, readRecovery, saveRecovery, storeRecovery } from "./recovery";

const failure = (error: unknown) => ({ error: (error as Error).message.replace(/^E[A-Z]+: /, "") });

const MAX_OPEN_BYTES = 256 * 1024 * 1024;

const ALL_FILES: FileFilter = { name: "All files", extensions: ["*"] };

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

  const choose = async (extensions: string[], properties: ("openFile" | "multiSelections")[]) => {
    const { filePaths } = await dialog.showOpenDialog(window, { filters: filters(extensions), properties });
    return filePaths;
  };

  reply("files:read", (path: string) => readDocument(path));
  reply("files:write", (path: string, bytes: Uint8Array) => writeDocument(path, bytes));
  reply("files:writeNew", (path: string, bytes: Uint8Array) => writeNewDocument(path, bytes));
  reply("files:unused", (path: string) => unusedPath(path));
  reply("files:stamp", (path: string) => stampOf(path));
  reply("files:list-recovery", async () => JSON.stringify(await listRecovery()));
  reply("files:read-recovery", (key: string, path: string) => readRecovery(key, path));
  reply("files:keep-recovery", (key: string) => keepRecovery(key));
  reply("files:discard-recovery", (key: string) => void discardRecovery(key).catch(() => undefined));
  answer("files:store-recovery", (key: string, path: string, piece: Uint8Array, start: number, last: boolean) =>
    storeRecovery(key, path, piece, start, last),
  );
  answer("files:save-recovery", (key: string, info: string, manifest: Uint8Array, paths: string[]) =>
    saveRecovery(key, info, manifest, paths),
  );
  answer("files:pick-paths", async (extensions: string[]) => {
    const paths = await choose(extensions, ["openFile", "multiSelections"]);
    return paths.length ? paths.map(allowFile) : null;
  });
  answer("files:pick-contents", async (extensions: string[], many: boolean) => {
    const paths = await choose(extensions, many ? ["openFile", "multiSelections"] : ["openFile"]);
    return Promise.all(paths.map(async (path) => ({ name: basename(path), bytes: await readFile(path) })));
  });
  answer("files:pick-save", async (suggested: string) => {
    const defaultPath = /[\\/]/.test(suggested) ? suggested : join(app.getPath("documents"), suggested);
    const extension = extname(suggested).slice(1);
    const { filePath } = await dialog.showSaveDialog(window, {
      defaultPath,
      filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }, ALL_FILES] : [],
    });
    return filePath ? allowSave(filePath) : null;
  });

  let waiting: string[] = [];
  const openWaiting = async () => {
    const paths = waiting;
    waiting = [];
    const failed: string[] = [];
    const damaged: string[] = [];
    for (const path of paths) {
      try {
        const details = await stat(path);
        if (!details.isFile()) throw new Error("This is not a file.");
        if (details.size > MAX_OPEN_BYTES) throw new Error("This file is larger than 256 MB, the most the editor can open.");
        const { repairs, warnings } = await bridge.open(basename(path), await readFile(path));
        const problems = [...(repairs ?? []), ...(warnings ?? [])];
        if (problems.length) damaged.push(`${basename(path)}: ${problems.join(" ")}`);
      } catch (error) {
        failed.push(`${basename(path)}: ${(error as Error).message}`);
      }
    }
    if (failed.length)
      await dialog.showMessageBox(window, { type: "error", message: "Some files could not be opened.", detail: failed.join("\n") });
    if (damaged.length)
      await dialog.showMessageBox(window, {
        type: "warning",
        message: "Some files opened with parts missing or repaired.",
        detail: `${damaged.join("\n")}\n\nSaving over the original keeps only what you see now.`,
      });
  };

  return {
    openWaiting,
    open(paths: string[]) {
      waiting.push(...paths);
      if (bridge.running) void openWaiting();
    },
    async choose() {
      this.open(await choose([], ["openFile", "multiSelections"]));
    },
  };
}
