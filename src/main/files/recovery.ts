import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { app } from "electron";
import { allowFile, isAllowed } from "./disk";

const KEY = /^\d+-\d+$/;
const HASH = /^[0-9a-f]{16,128}$/;
const DOCUMENT = "document.figcraft";
const INFO = "info.json";
const IMAGES = "images";
const REOPENING = "reopening";

type Info = { name: string; file: string | null };
export type Recovery = Info & { key: string };

const root = () => join(app.getPath("userData"), "recovery");

function folder(key: string) {
  if (!KEY.test(key)) throw new Error("That is not a recovery copy.");
  return join(root(), key);
}

function image(key: string, hash: string) {
  if (!HASH.test(hash)) throw new Error("That is not part of a recovery copy.");
  return join(folder(key), IMAGES, hash);
}

const current = new Set<string>();
const reopening = new Set<string>();
const arriving = new Map<string, Uint8Array[]>();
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

function copies(): Recovery[] {
  let keys: string[] = [];
  try {
    keys = readdirSync(root()).filter((key) => KEY.test(key));
  } catch {}
  return keys.sort().flatMap((key) => {
    try {
      return [{ key, ...(JSON.parse(readFileSync(join(folder(key), INFO), "utf8")) as Info) }];
    } catch {
      return existsSync(join(folder(key), DOCUMENT)) ? [{ key, name: "Untitled", file: null }] : [];
    }
  });
}

const isHeld = ({ key }: Recovery) => existsSync(join(folder(key), REOPENING));

export const hasRecovery = () => copies().length > 0;

export const heldRecovery = () => copies().filter((copy) => isHeld(copy) && !reopening.has(copy.key));

export const incompleteRecovery = (key: string) => copies().find((copy) => copy.key === key)?.name ?? "this design";

export const releaseRecovery = (key: string) => rm(join(folder(key), REOPENING), { force: true });

async function removeUnfinished() {
  const known = new Set([...copies().map(({ key }) => key), ...current]);
  const keys = (await readdir(root()).catch(() => [])).filter((key) => KEY.test(key) && !known.has(key));
  for (const key of keys)
    if (!existsSync(join(folder(key), INFO))) await rm(folder(key), { recursive: true, force: true }).catch(() => undefined);
}

export const listRecovery = () =>
  inOrder(async () => {
    await removeUnfinished();
    const ready = copies().filter((copy) => !isHeld(copy));
    for (const { file } of ready) {
      const [path] = file?.split("\n") ?? [];
      if (path) allowFile(path);
    }
    return ready;
  });

export function readRecovery(key: string, part: string) {
  if (part !== DOCUMENT) return readFileSync(image(key, part));
  writeFileSync(join(folder(key), REOPENING), "");
  for (const earlier of reopening) rmSync(join(folder(earlier), REOPENING), { force: true });
  reopening.add(key);
  return readFileSync(join(folder(key), DOCUMENT));
}

export async function trustReopened() {
  for (const key of reopening) await releaseRecovery(key);
}

export const failRecovery = (key: string) => void reopening.delete(key);

export async function keepRecovery(key: string) {
  current.add(key);
  reopening.delete(key);
  await releaseRecovery(key);
}

export async function storeRecovery(key: string, hash: string, piece: Uint8Array, start: number, last: boolean) {
  const file = image(key, hash);
  current.add(key);
  const pieces = start ? [...(arriving.get(file) ?? []), piece] : [piece];
  arriving.set(file, pieces);
  if (!last) return;
  arriving.delete(file);
  await inOrder(async () => {
    if (closing) return;
    await mkdir(join(folder(key), IMAGES), { recursive: true });
    await replace(file, Buffer.concat(pieces));
  });
}

async function removeUnused(directory: string, kept: Set<string>) {
  for (const name of await readdir(directory)) if (!kept.has(name)) await rm(join(directory, name), { force: true });
}

export function saveRecovery(key: string, info: string, document: Uint8Array, hashes: string[]) {
  const directory = folder(key);
  const { name, file }: Info = JSON.parse(info);
  const [path] = file?.split("\n") ?? [];
  const details: Info = { name, file: path && isAllowed(path) ? file : null };
  current.add(key);
  return inOrder(async () => {
    if (closing) return;
    await mkdir(join(directory, IMAGES), { recursive: true });
    await replace(join(directory, DOCUMENT), document);
    await replace(join(directory, INFO), JSON.stringify(details));
    await removeUnused(join(directory, IMAGES), new Set(hashes));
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

export function disownRecovery() {
  current.clear();
  reopening.clear();
  arriving.clear();
}

export function clearRecovery() {
  closing = true;
  return inOrder(async () => {
    for (const key of current) await rm(folder(key), { recursive: true, force: true });
    for (const key of reopening) await releaseRecovery(key);
    current.clear();
  });
}
