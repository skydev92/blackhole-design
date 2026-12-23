import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { AGENT_IDS, type AgentId } from "@shared/agent";
import { app } from "electron";
import { isInside, isNetworkPath, realPath } from "../../files/disk";

type Access = { editsIn: string[]; stopped: string[] };

export type ChatApps = Partial<Record<AgentId, Access>>;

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
    const known = AGENT_IDS.filter((id) => raw[id]).map((id) => [
      id,
      { editsIn: texts(raw[id]?.editsIn), stopped: texts(raw[id]?.stopped) },
    ]);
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
  if (access && !access.editsIn.includes(folder))
    saveChatApps({ ...chatApps(), [id]: { ...access, editsIn: [folder, ...access.editsIn] } });
}

export function rememberStopped(id: AgentId, session: string, isStopped: boolean) {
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

export const isHidden = (path: string) => path.split(/[\\/]/).some((part) => part.startsWith("."));

export function isWithin(folder: string | undefined, path: string) {
  if (folder === undefined || isNetworkPath(path) || realPath(folder) !== folder) return false;
  const isOpen = (place: string) => isInside(folder, place) && !isHidden(relative(folder, place));
  return isOpen(resolve(path)) && isOpen(realPath(path));
}
