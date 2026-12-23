import { randomUUID } from "node:crypto";
import {
  chmodSync,
  constants,
  copyFileSync,
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, parse } from "node:path";
import { app } from "electron";
import { settings, updateSettings } from "../settings";

const MAX_KNOWN_FILES = 100;

const chosen = new Set<string>();
const saveFolders = new Set<string>();
const stamps = new Map<string, string>();
const seen = new Map<string, string>();
const newFiles = new Set<string>();
const ABSENT = "absent";
let picked: string | undefined;

const forEditor = (path: string) => (process.platform === "win32" ? path.replaceAll("\\", "/") : path);

function realPath(path: string) {
  const file = normalize(path);
  try {
    return realpathSync.native(file);
  } catch {
    return join(realpathSync.native(dirname(file)), basename(file));
  }
}

function allowed(path: string) {
  const file = realPath(path);
  if (!chosen.has(file) && !settings().knownFiles.includes(file)) throw new Error("Open or save this file from the File menu first.");
  return file;
}

function remember(file: string) {
  updateSettings({ knownFiles: [file, ...settings().knownFiles.filter((known) => known !== file)].slice(0, MAX_KNOWN_FILES) });
  app.addRecentDocument(file);
}

export function allowFile(path: string) {
  const file = realPath(path);
  chosen.add(file);
  return forEditor(file);
}

export function allowSave(path: string) {
  const file = realPath(path);
  saveFolders.add(dirname(file));
  picked = file;
  seen.set(file, lstatSync(file, { throwIfNoEntry: false }) ? readStamp(file).join() : ABSENT);
  return allowFile(path);
}

function unusedIn(folder: string, name: string) {
  const { name: stem, ext } = parse(name);
  for (let number = 0; ; number++) {
    const file = join(folder, number ? `${stem}-${number}${ext}` : name);
    if (!newFiles.has(file) && !lstatSync(file, { throwIfNoEntry: false })) return file;
  }
}

export function unusedPath(path: string) {
  const folder = dirname(realPath(path));
  if (!saveFolders.has(folder)) throw new Error("Choose where to save these files first.");
  const file = unusedIn(folder, basename(path));
  newFiles.add(file);
  return allowFile(file);
}

const readStamp = (file: string) => {
  const { size, mtimeMs } = statSync(file);
  return [size, Math.floor(mtimeMs)];
};

export function savedStamp(path: string) {
  try {
    return stamps.get(realPath(path));
  } catch {
    return stamps.get(normalize(path));
  }
}

export function isUnchanged(path: string, stamp: string | undefined) {
  try {
    const file = allowed(path);
    if (readStamp(file).join() !== stamp) return false;
    stamps.set(file, stamp);
    return true;
  } catch {
    return false;
  }
}

function noteStamp(file: string) {
  const stamp = readStamp(file).join();
  stamps.set(file, stamp);
  seen.set(file, stamp);
}

function publish(temporary: string, file: string, isNew: boolean) {
  if (isNew) {
    if (lstatSync(file, { throwIfNoEntry: false }))
      throw new Error(`${basename(file)} already exists there. Choose another name or folder.`);
    copyFileSync(temporary, file, constants.COPYFILE_EXCL);
    rmSync(temporary, { force: true });
    return;
  }
  const known = seen.get(file);
  if (known && lstatSync(file, { throwIfNoEntry: false }) && readStamp(file).join() !== known)
    throw new Error("Another app changed this file while you were saving. Save again to choose what to keep.");
  renameSync(temporary, file);
}

export function readDocument(path: string) {
  const file = allowed(path);
  noteStamp(file);
  const bytes = readFileSync(file);
  remember(file);
  return bytes;
}

function store(file: string, bytes: Uint8Array, isNew: boolean) {
  const previous = lstatSync(file, { throwIfNoEntry: false });
  const temporary = join(dirname(file), `.${randomUUID()}.tmp`);
  writeFileSync(temporary, "", { flag: "wx" });
  try {
    writeFileSync(temporary, bytes, { flush: true });
    if (previous) chmodSync(temporary, previous.mode);
    publish(temporary, file, isNew);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  noteStamp(file);
}

export function writeDocument(path: string, bytes: Uint8Array) {
  const file = isAbsolute(path) ? allowed(path) : unusedIn(app.getPath("downloads"), basename(path));
  const isNew = newFiles.delete(file);
  store(file, bytes, isNew);
  if (!isNew && isAbsolute(path)) remember(file);
}

export function writeNewDocument(path: string, bytes: Uint8Array) {
  const file = realPath(path);
  if (file === picked) return writeDocument(path, bytes);
  if (!saveFolders.has(dirname(file))) throw new Error("Choose where to save these files first.");
  store(file, bytes, true);
  chosen.add(file);
}

export function stampOf(path: string) {
  const file = allowed(path);
  const stamp = readStamp(file);
  seen.set(file, stamp.join());
  return stamp;
}
