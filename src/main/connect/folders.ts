import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { FolderAppId } from "@shared/agent";
import { type SettingsPlaces, settingsPlaces } from "../agents/launch";
import { outsideDir, writePrivate } from "../tools/outside/access";
import { PLUGIN, pluginDir } from "./plugin";

const CURSOR_RULE = `Mcp(plugin-${PLUGIN}-${PLUGIN}:*)`;

type Place = { folder: string; approvedIn: string };

type CursorSettings = { version?: number; editor?: object; permissions?: { allow?: string[]; deny?: string[] } };

const isThere = (file: string) => !!lstatSync(file, { throwIfNoEntry: false });

const cursorSettings = ({ CURSOR_CONFIG_DIR: own, XDG_CONFIG_HOME: shared }: SettingsPlaces) =>
  join(own || (shared ? join(shared, "cursor") : join(homedir(), ".cursor")), "cli-config.json");

const openCodeSettings = ({ OPENCODE_CONFIG_DIR: own, XDG_CONFIG_HOME: shared }: SettingsPlaces) =>
  own || join(shared || join(homedir(), ".config"), "opencode");

function readCursorSettings(file: string): CursorSettings {
  if (!isThere(file)) return { version: 1, editor: { vimMode: false } };
  try {
    const found = JSON.parse(readFileSync(file, "utf8")) as CursorSettings;
    if (![found.permissions?.allow ?? [], found.permissions?.deny ?? []].every(Array.isArray)) throw new Error("Not a list");
    return found;
  } catch {
    throw new Error(`The app cannot read ${file}, so it did not change it.`);
  }
}

const isApproved = (file: string) => !!readCursorSettings(file).permissions?.allow?.includes(CURSOR_RULE);

function approve(file: string, approved: boolean) {
  const found = readCursorSettings(file);
  const { allow = [], deny = [], ...others } = found.permissions ?? {};
  const kept = allow.filter((rule) => rule !== CURSOR_RULE);
  const next = { ...found, permissions: { ...others, allow: approved ? [...kept, CURSOR_RULE] : kept, deny } };
  mkdirSync(dirname(file), { recursive: true });
  const target = isThere(file) ? realpathSync(file) : file;
  const temporary = `${target}.${PLUGIN}.tmp`;
  writeFileSync(temporary, JSON.stringify(next, null, 2), { mode: existsSync(target) ? statSync(target).mode : 0o600 });
  renameSync(temporary, target);
}

const record = () => join(outsideDir(), "plugins.json");

function placed(): Partial<Record<FolderAppId, Place>> {
  try {
    return JSON.parse(readFileSync(record(), "utf8")) ?? {};
  } catch {
    return {};
  }
}

function removeOwn(folder: string) {
  if (basename(folder) !== PLUGIN) throw new Error(`${folder} is not the app's own folder, so it stays.`);
  rmSync(folder, { recursive: true, force: true });
}

export function removeFolder(agent: FolderAppId) {
  const { [agent]: place, ...others } = placed();
  if (!place) return;
  const isOurs = !!place.approvedIn && isApproved(place.approvedIn);
  removeOwn(place.folder);
  if (isOurs) approve(place.approvedIn, false);
  writePrivate(record(), others);
}

async function placeOf(agent: FolderAppId): Promise<Place> {
  const places = await settingsPlaces();
  if (agent === "opencode") return { folder: join(openCodeSettings(places), "plugins", PLUGIN), approvedIn: "" };
  const file = cursorSettings(places);
  return {
    folder: join(homedir(), ".cursor", "plugins", "local", PLUGIN),
    approvedIn: isApproved(file) && placed().cursor?.approvedIn !== file ? "" : file,
  };
}

export async function installFolder(agent: FolderAppId) {
  const place = await placeOf(agent);
  removeFolder(agent);
  writePrivate(record(), { ...placed(), [agent]: place });
  if (place.approvedIn) approve(place.approvedIn, true);
  removeOwn(place.folder);
  cpSync(join(pluginDir(), PLUGIN), place.folder, { recursive: true });
}
