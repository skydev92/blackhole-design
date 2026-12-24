import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AGENT_IDS, type AgentId, type AgentModel, CHAT_APP_IDS, type ChatAppId } from "@shared/agent";
import { CHAT_WIDTH, type Layout, type Preferences, type Theme } from "@shared/shell";
import { app } from "electron";

export type Settings = Preferences & {
  layout: Layout;
  window: { width: number; height: number; maximized: boolean };
  recentFiles: string[];
  libraries: string[];
  projects: string[];
  pluginsLeft: ChatAppId[];
  agentModels: Partial<Record<AgentId, AgentModel[]>>;
};

const THEMES: Theme[] = ["system", "light", "dark"];

const defaults: Settings = {
  theme: "system",
  welcomed: false,
  layout: { chatWidth: CHAT_WIDTH.initial, chatOpen: true },
  window: { width: 1480, height: 940, maximized: false },
  recentFiles: [],
  libraries: [],
  projects: [],
  pluginsLeft: [],
  agentModels: {},
};

const file = () => join(app.getPath("userData"), "settings.json");

let current: Settings | undefined;

export function parseLayout(value: unknown): Layout {
  const raw = (value ?? {}) as Partial<Layout>;
  const width = Number.isFinite(raw.chatWidth) ? Number(raw.chatWidth) : defaults.layout.chatWidth;
  return { chatWidth: Math.round(Math.min(CHAT_WIDTH.max, Math.max(CHAT_WIDTH.min, width))), chatOpen: raw.chatOpen !== false };
}

export function parsePreferences(value: unknown): Partial<Preferences> {
  const { theme, welcomed } = (value ?? {}) as Partial<Preferences>;
  return { ...(theme && THEMES.includes(theme) && { theme }), ...(typeof welcomed === "boolean" && { welcomed }) };
}

const paths = (value: unknown) => (Array.isArray(value) ? value.filter((path): path is string => typeof path === "string") : []);

const isModel = (value: unknown): value is AgentModel => {
  const { id, label, isDefault } = (value ?? {}) as Partial<AgentModel>;
  return typeof id === "string" && typeof label === "string" && typeof isDefault === "boolean";
};

function parseModels(value: unknown): Settings["agentModels"] {
  const raw = (value ?? {}) as Record<string, unknown>;
  const known = AGENT_IDS.map((id) => [id, raw[id]] as const).filter(([, models]) => Array.isArray(models) && models.every(isModel));
  return Object.fromEntries(known);
}

function load(): Settings {
  try {
    const raw = JSON.parse(readFileSync(file(), "utf8"));
    return {
      ...defaults,
      ...parsePreferences(raw),
      layout: parseLayout(raw.layout),
      window: { ...defaults.window, ...raw.window },
      recentFiles: paths(raw.recentFiles),
      libraries: paths(raw.libraries),
      projects: paths(raw.projects),
      pluginsLeft: CHAT_APP_IDS.filter((id) => paths(raw.pluginsLeft).includes(id)),
      agentModels: parseModels(raw.agentModels),
    };
  } catch {
    return defaults;
  }
}

export function settings(): Settings {
  current ??= load();
  return current;
}

export function updateSettings(change: Partial<Settings>) {
  current = { ...settings(), ...change };
  try {
    mkdirSync(dirname(file()), { recursive: true });
    const temporary = `${file()}.tmp`;
    writeFileSync(temporary, JSON.stringify(current, null, 2));
    renameSync(temporary, file());
  } catch (error) {
    console.error("The settings could not be saved.", error);
  }
}
