import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { CHAT_APP_IDS, type ChatAppId } from "@shared/agent";
import { app } from "electron";
import { isInside, isNetworkPath, realPath } from "../../files/disk";

export type Access = { editsIn: string[]; stopped: string[]; asks: boolean; edition?: string };

export const NEW_ACCESS: Access = { editsIn: [], stopped: [], asks: false };

export type ChatApps = Partial<Record<ChatAppId, Access>>;

export const outsideDir = () => join(app.getPath("userData"), "outside");

const file = () => join(outsideDir(), "chat-apps.json");

const texts = (value: unknown) => (Array.isArray(value) ? value.filter((text): text is string => typeof text === "string") : []);

let current: ChatApps | undefined;

export function writePrivate(path: string, value: object) {
  mkdirSync(outsideDir(), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
  chmodSync(temporary, 0o600);
  renameSync(temporary, path);
}

function load(): ChatApps {
  try {
    const raw = JSON.parse(readFileSync(file(), "utf8")) as Record<string, Partial<Record<keyof Access, unknown>> | undefined>;
    const known = CHAT_APP_IDS.flatMap((id) => {
      const { editsIn, stopped, asks, edition } = raw[id] ?? {};
      if (!raw[id]) return [];
      const access = { editsIn: texts(editsIn), stopped: texts(stopped), asks: asks === true };
      return [[id, typeof edition === "string" ? { ...access, edition } : access]];
    });
    return Object.fromEntries(known);
  } catch {
    return {};
  }
}

export function chatApps() {
  current ??= load();
  return current;
}

export function saveChatApps(next: ChatApps) {
  writePrivate(file(), next);
  current = next;
}

export function rememberFolder(id: ChatAppId, folder: string) {
  const access = chatApps()[id];
  if (access && !access.editsIn.includes(folder))
    saveChatApps({ ...chatApps(), [id]: { ...access, editsIn: [folder, ...access.editsIn] } });
}

export function rememberStopped(id: ChatAppId, session: string, isStopped: boolean) {
  const access = chatApps()[id];
  if (!access || access.stopped.includes(session) === isStopped) return;
  const others = access.stopped.filter((known) => known !== session);
  saveChatApps({ ...chatApps(), [id]: { ...access, stopped: isStopped ? [session, ...others] : others } });
}

export function workFolder(given: string) {
  if (!isAbsolute(given) || isNetworkPath(given)) return undefined;
  const folder = realPath(given);
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return undefined;
  const isWide = [homedir(), app.getPath("userData")].map(realPath).some((inner) => folder === inner || isInside(folder, inner));
  return isWide ? undefined : folder;
}

const isHidden = (path: string) => path.split(/[\\/]/).some((part) => part.startsWith("."));

export function isWithin(folder: string | undefined, path: string) {
  if (folder === undefined || isNetworkPath(path) || realPath(folder) !== folder) return false;
  const isOpen = (place: string) => isInside(folder, place) && !isHidden(relative(folder, place));
  return isOpen(resolve(path)) && isOpen(realPath(path));
}
