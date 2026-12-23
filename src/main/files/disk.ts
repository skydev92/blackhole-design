import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from "node:path";
import { app } from "electron";
import { settings, updateSettings } from "../settings";
import { jobFiles, type Stamp } from "./jobs";

const CHANGED = "Another app changed this file while it was being saved, so it was not replaced. Use Save As to keep your version.";

const MOST_LIBRARIES = 200;

const chosen = new Set<string>();
const targets = new Map<string, Stamp | null>();
let exporting: { folder: string; replaces?: boolean } | undefined;

export const forEditor = (path: string) => (process.platform === "win32" ? path.replaceAll("\\", "/") : path);

export function realPath(path: string): string {
  const file = normalize(path);
  try {
    return realpathSync.native(file);
  } catch {
    const folder = dirname(file);
    return folder === file ? file : join(realPath(folder), basename(file));
  }
}

export function isInside(folder: string, file: string) {
  const path = relative(folder, file);
  return path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

export const isLink = (file: string) => lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

const hasLink = (folder: string, file: string): boolean => isInside(folder, file) && (isLink(file) || hasLink(folder, dirname(file)));

export const isNetworkPath = (file: string) => process.platform === "win32" && /^[\\/]{2}/.test(file);

const isChosen = (file: string) => chosen.has(file) || settings().recentFiles.includes(file);

const isLibrary = (file: string) => settings().libraries.includes(file);

const isExport = (file: string) => exporting !== undefined && isInside(exporting.folder, file);

export const isSame = (one: Stamp | null | undefined, other: Stamp | null | undefined) => String(one) === String(other);

export function stampOf(file: string): Stamp | null {
  const details = statSync(file, { throwIfNoEntry: false });
  return details ? [details.size, Math.floor(details.mtimeMs)] : null;
}

function known(path: string, matches: (file: string) => unknown) {
  const written = normalize(path);
  if (isNetworkPath(written) && !matches(written)) return undefined;
  const file = realPath(written);
  return matches(file) ? file : undefined;
}

export const isAllowed = (path: string) => known(path, isChosen) !== undefined;

function granted(file: string | undefined) {
  if (file === undefined) throw new Error("Open or save this file from the File menu first.");
  return file;
}

const allowed = (path: string) => granted(known(path, isChosen));

export function reachable(path: string) {
  const file = granted(known(path, (file) => isChosen(file) || isExport(file)));
  if (exporting && hasLink(exporting.folder, normalize(path)))
    throw new Error("This name is a link to another file or folder, so it was not replaced.");
  return file;
}

export function allowFile(path: string) {
  const file = realPath(path);
  chosen.add(file);
  return forEditor(file);
}

export function allowTarget(path: string) {
  const allowedPath = allowFile(path);
  targets.set(realPath(path), stampOf(realPath(path)));
  return allowedPath;
}

export function allowFolder(path: string) {
  const folder = realPath(path);
  exporting = { folder };
  targets.clear();
  return forEditor(folder);
}

export const recentFiles = () => settings().recentFiles.map(forEditor);

export function keepRecentFiles(paths: string[]) {
  const files = paths.flatMap((path) => known(path, isChosen) ?? []);
  const before = settings().recentFiles;
  const opened = files.filter((file, place) => place === 0 || !before.includes(file));
  for (const file of opened.reverse()) app.addRecentDocument(file);
  updateSettings({ recentFiles: files });
}

export const readDocument = (path: string, limit: number, job?: string) => readBytes(jobFiles(job)?.reads(path) ?? allowed(path), limit);

export function readLibrary(path: string, limit: number, job?: string) {
  const file = jobFiles(job)?.reads(path) ?? granted(known(path, (file) => isChosen(file) || isLibrary(file)));
  const bytes = readBytes(file, limit);
  if (!isLibrary(file)) updateSettings({ libraries: [file, ...settings().libraries].slice(0, MOST_LIBRARIES) });
  return bytes;
}

function readBytes(file: string, limit: number) {
  const handle = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const details = fstatSync(handle);
    if (!details.isFile()) throw new Error("This is not a file that can be opened.");
    if (details.size > limit) throw new Error("This file is too large.");
    const bytes = readFileSync(handle);
    chosen.add(file);
    return bytes;
  } finally {
    closeSync(handle);
  }
}

function detailsOf(file: string) {
  const { size, mtimeMs, birthtimeMs } = statSync(file);
  return { size, modified: Math.floor(mtimeMs), created: Math.floor(birthtimeMs) };
}

export const statDocument = (path: string, job?: string) =>
  detailsOf(jobFiles(job)?.finds(path) ?? known(path, isLibrary) ?? reachable(path));

export async function expectedAt(path: string, was: Stamp | null, ask: (file: string, folder: string) => Promise<boolean>) {
  const file = reachable(path);
  const current = exporting;
  if (was && isChosen(file)) return was;
  if (targets.has(file) || !current || !isExport(file)) return targets.get(file);
  const found = stampOf(file);
  if (found) current.replaces ??= await ask(basename(path), basename(current.folder));
  if (found && !current.replaces) throw new Error("The file that was already there was kept.");
  return found;
}

function publish(temporary: string, file: string, isNew: boolean) {
  if (!isNew) return renameSync(temporary, file);
  try {
    try {
      linkSync(temporary, file);
    } catch {
      const { atime, mtime } = statSync(temporary);
      copyFileSync(temporary, file, constants.COPYFILE_EXCL);
      utimesSync(file, atime, mtime);
    }
  } catch (error) {
    throw (error as NodeJS.ErrnoException).code === "EEXIST" ? new Error(CHANGED) : error;
  }
  rmSync(temporary, { force: true });
}

export function writeDocument(path: string, bytes: Uint8Array, expected: Stamp | null | undefined) {
  const file = reachable(path);
  return replaceFile(file, bytes, expected, !isChosen(file));
}

export function writeForJob(path: string, bytes: Uint8Array, job: string) {
  const files = jobFiles(job);
  if (!files) throw new Error("This step has ended.");
  const { file, expected } = files.writes(path, bytes);
  if (expected && !stampOf(file)) throw new Error(CHANGED);
  const written = replaceFile(file, bytes, expected, true, true);
  chosen.add(file);
  files.wrote(file);
  return written;
}

function replaceFile(file: string, bytes: Uint8Array, expected: Stamp | null | undefined, inNewFolders: boolean, isExact = false) {
  if (inNewFolders) mkdirSync(dirname(file), { recursive: true });
  const previous = statSync(file, { throwIfNoEntry: false });
  const temporary = join(dirname(file), `.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, bytes, { flag: "wx", flush: true });
    if (previous) chmodSync(temporary, previous.mode);
    const now = stampOf(file);
    if (expected !== undefined && (now || isExact) && !isSame(now, expected)) throw new Error(CHANGED);
    const written = detailsOf(temporary);
    publish(temporary, file, !now);
    targets.delete(file);
    return written;
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}
