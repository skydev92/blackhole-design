import { readdirSync, readFileSync } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { zstdCompress } from "node:zlib";
import { app } from "electron";
import { isUnchanged, savedStamp } from "./disk";

const root = () => join(app.getPath("userData"), "recovery");

const KEY = /^\d+-\d+$/;

function folder(key: string) {
  if (!KEY.test(key)) throw new Error("That is not a recovery copy.");
  return join(root(), key);
}

const MANIFEST = "manifest.json";
const INFO = "info.json";
const compress = promisify(zstdCompress);

const OBJECT = /^(tiles|blobs)\/[0-9a-f]{64}\.zst$/;

function objectFile(key: string, path: string) {
  if (!OBJECT.test(path)) throw new Error("That is not part of a recovery copy.");
  return join(folder(key), path);
}

const current = new Set<string>();
let closing = false;
let queue: Promise<unknown> = Promise.resolve();

function inOrder<T>(work: () => Promise<T>) {
  const result = queue.then(work);
  queue = result.catch(() => undefined);
  return result;
}

async function replace(file: string, data: string | Uint8Array) {
  const temporary = `${file}.tmp`;
  const handle = await open(temporary, "w");
  try {
    await writeFile(handle, data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, file);
}

type Entry = { key: string; name: string; path: string | null; stamp?: string };

function entries(): Entry[] {
  let keys: string[] = [];
  try {
    keys = readdirSync(root());
  } catch {}
  return keys.sort().flatMap((key) => {
    try {
      return [{ key, ...JSON.parse(readFileSync(join(folder(key), INFO), "utf8")) }];
    } catch {
      return [];
    }
  });
}

const isUnfinished = (key: string) =>
  stat(join(folder(key), INFO)).then(
    () => false,
    (error: NodeJS.ErrnoException) => error.code === "ENOENT",
  );

async function removeUnfinished() {
  for (const key of await readdir(root()))
    if (KEY.test(key) && !current.has(key) && (await isUnfinished(key))) await rm(folder(key), { recursive: true, force: true });
}

export const listRecovery = () =>
  inOrder(async () => {
    await removeUnfinished().catch(() => undefined);
    return entries().map(({ key, name, path, stamp }) => ({ key, name, path: path && isUnchanged(path, stamp) ? path : null }));
  });

export const readRecovery = (key: string, path: string) =>
  readFileSync(path === MANIFEST ? join(folder(key), MANIFEST) : objectFile(key, path));

export const keepRecovery = (key: string) => void current.add(key);

const arriving = new Map<string, Uint8Array[]>();

export async function storeRecovery(key: string, path: string, piece: Uint8Array, start: number, last: boolean) {
  const file = objectFile(key, path);
  current.add(key);
  const pieces = start ? [...(arriving.get(file) ?? []), piece] : [piece];
  arriving.set(file, pieces);
  if (!last) return;
  arriving.delete(file);
  await inOrder(async () => {
    if (closing) return;
    await mkdir(dirname(file), { recursive: true });
    await replace(file, await compress(Buffer.concat(pieces)));
  });
}

async function removeUnused(directory: string, kept: Set<string>) {
  for (const kind of await readdir(directory, { withFileTypes: true }))
    for (const file of kind.isDirectory() ? await readdir(join(directory, kind.name)) : []) {
      const path = `${kind.name}/${file}`;
      if (OBJECT.test(path) && !kept.has(path)) await rm(join(directory, path), { force: true });
    }
}

export function saveRecovery(key: string, info: string, manifest: Uint8Array, paths: string[]) {
  const directory = folder(key);
  const { name, path }: Entry = JSON.parse(info);
  const details = JSON.stringify({ name, path, stamp: path ? savedStamp(path) : undefined });
  const kept = new Set(paths);
  current.add(key);
  return inOrder(async () => {
    if (closing) return;
    await mkdir(directory, { recursive: true });
    await replace(join(directory, MANIFEST), manifest);
    await replace(join(directory, INFO), details);
    await removeUnused(directory, kept).catch(() => undefined);
  });
}

export function discardRecovery(key: string) {
  const directory = folder(key);
  for (const file of arriving.keys()) if (file.startsWith(join(directory, "/"))) arriving.delete(file);
  return inOrder(async () => {
    await rm(directory, { recursive: true, force: true });
    current.delete(key);
  });
}

export const hasRecovery = () => entries().length > 0;

export const ownsRecovery = () => current.size > 0;

export function disownRecovery() {
  current.clear();
  arriving.clear();
}

export function clearRecovery() {
  closing = true;
  return inOrder(async () => {
    for (const key of current) await rm(folder(key), { recursive: true, force: true });
    current.clear();
  });
}
