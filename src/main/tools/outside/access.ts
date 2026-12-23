import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { AGENT_IDS, type AgentId } from "@shared/agent";
import { app } from "electron";
import { isInside, isNetworkPath, realPath } from "../../files/disk";

type Access = { folders: string[] };

export type ChatApps = Partial<Record<AgentId, Access>>;

export const outsideDir = () => join(app.getPath("userData"), "outside");
export const ownFolder = () => join(app.getPath("documents"), "Blackhole Design");

const file = () => join(outsideDir(), "chat-apps.json");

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
    const raw = JSON.parse(readFileSync(file(), "utf8")) as Record<string, { folders?: unknown } | undefined>;
    const known = AGENT_IDS.filter((id) => raw[id]).map((id) => {
      const folders = raw[id]?.folders;
      return [id, { folders: Array.isArray(folders) ? folders.filter((folder) => typeof folder === "string") : [] }];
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

export function rememberFolder(id: AgentId, folder: string) {
  const access = chatApps()[id];
  if (access && !access.folders.includes(folder))
    saveChatApps({ ...chatApps(), [id]: { ...access, folders: [folder, ...access.folders] } });
}

export function workFolder(given: string) {
  if (!isAbsolute(given) || isNetworkPath(given)) return undefined;
  const folder = realPath(given);
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return undefined;
  const isWide = [homedir(), app.getPath("userData")].map(realPath).some((inner) => folder === inner || isInside(folder, inner));
  return isWide ? undefined : folder;
}

export function isWithin(folders: (string | undefined)[], path: string) {
  if (isNetworkPath(path)) return false;
  const real = realPath(path);
  return folders.some((folder) => {
    if (folder === undefined || !isInside(realPath(folder), real)) return false;
    return !relative(realPath(folder), real)
      .split(sep)
      .some((part) => part.startsWith("."));
  });
}
