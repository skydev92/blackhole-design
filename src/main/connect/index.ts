import { rmSync } from "node:fs";
import { AGENT_IDS, type AgentId } from "@shared/agent";
import type { ChatAppState } from "@shared/outside";
import { type BrowserWindow, dialog, ipcMain, shell } from "electron";
import { findAgent, type Launch, readOutput } from "../agents/launch";
import type { EditorBridge } from "../editor/bridge";
import { settings, updateSettings } from "../settings";
import type { ChatAppAccess } from "../tools/outside";
import { chatApps } from "../tools/outside/access";
import { AGENT_NAMES } from "../tools/outside/session";
import { PLUGIN, pluginDir, pluginEdition, saveZips, writePlugin } from "./plugin";

const ID = `${PLUGIN}@${PLUGIN}`;

const INSTALL: Record<AgentId, string[]> = { claude: ["install", ID], codex: ["add", ID] };
const REMOVE: Record<AgentId, string[]> = { claude: ["uninstall", ID], codex: ["remove", ID] };

const LIST: Record<AgentId, string[]> = { claude: ["list", "--json"], codex: ["list", "--marketplace", PLUGIN, "--json"] };

const plugin = (launch: Launch, args: string[]) => readOutput(launch, ["plugin", ...args]);

async function launchOf(agent: AgentId) {
  const launch = await findAgent(agent);
  if (!launch) throw new Error(`The command line version of ${AGENT_NAMES[agent]} is not on this computer.`);
  return launch;
}

const LISTED = new RegExp(`"name":\\s*"${PLUGIN}"`);

const reasonOf = (error: unknown) => {
  const { stderr, message } = error as { stderr?: string; message: string };
  return stderr?.trim().split("\n").at(-1) || message;
};

async function removeFrom(launch: Launch, agent: AgentId) {
  await plugin(launch, REMOVE[agent]).catch(() => undefined);
  await plugin(launch, ["marketplace", "remove", PLUGIN]).catch(() => undefined);
}

async function installPlugin(launch: Launch, agent: AgentId) {
  await removeFrom(launch, agent);
  await plugin(launch, ["marketplace", "add", pluginDir()]);
  await plugin(launch, INSTALL[agent]);
}

async function removePlugin(agent: AgentId) {
  const launch = await launchOf(agent);
  await plugin(launch, REMOVE[agent]).catch(() => undefined);
  const isKept = (await plugin(launch, LIST[agent])).includes(ID);
  await plugin(launch, ["marketplace", "remove", PLUGIN]).catch(() => undefined);
  const { [agent]: name } = AGENT_NAMES;
  if (isKept) throw new Error(`${name} kept the plugin. Run “${agent} plugin ${REMOVE[agent].join(" ")}”.`);
  if (LISTED.test(await plugin(launch, ["marketplace", "list", "--json"])))
    throw new Error(`${name} kept the plugin's source. Run “${agent} plugin marketplace remove ${PLUGIN}”.`);
}

const isLeft = (agent: AgentId) => settings().pluginsLeft.includes(agent);

const markLeft = (agent: AgentId, left: boolean) =>
  updateSettings({ pluginsLeft: [...settings().pluginsLeft.filter((id) => id !== agent), ...(left ? [agent] : [])] });

function stateOf(agent: AgentId): ChatAppState {
  const access = chatApps()[agent];
  if (!access) return { agent, setup: isLeft(agent) ? "left" : "none", asks: false };
  const setup = access.edition === undefined ? "by-hand" : access.edition === pluginEdition() ? "connected" : "outdated";
  return { agent, setup, asks: access.asks };
}

export function serveConnect(window: BrowserWindow, bridge: EditorBridge, access: ChatAppAccess) {
  const list = () => AGENT_IDS.map(stateOf);

  const write = async () => {
    const commands = await bridge.commands().catch(() => undefined);
    if (!commands) throw new Error("The editor is not running. Wait until it is ready, then try again.");
    writePlugin(commands);
  };

  const clean = async (agent: AgentId) => {
    markLeft(agent, true);
    await removePlugin(agent);
    markLeft(agent, false);
  };

  const connect = async (agent: AgentId) => {
    const launch = await launchOf(agent);
    const { [agent]: before } = chatApps();
    await write();
    markLeft(agent, true);
    await access.set(agent, {});
    try {
      await installPlugin(launch, agent);
    } catch (error) {
      if (!before) await access.remove(agent);
      if (before?.edition === undefined) await clean(agent).catch(() => undefined);
      throw new Error(`${AGENT_NAMES[agent]} did not take the plugin. ${reasonOf(error)}`);
    }
    await access.set(agent, { edition: pluginEdition() });
    markLeft(agent, false);
  };

  const disconnect = async (agent: AgentId) => {
    const wasInstalled = isLeft(agent) || chatApps()[agent]?.edition !== undefined;
    if (wasInstalled) markLeft(agent, true);
    await access.remove(agent);
    if (wasInstalled) await clean(agent);
    if (list().every(({ setup }) => setup === "none")) rmSync(pluginDir(), { recursive: true, force: true });
  };

  const save = async (agent: AgentId) => {
    const { filePaths } = await dialog.showOpenDialog(window, {
      properties: ["openDirectory", "createDirectory"],
      buttonLabel: "Save Here",
    });
    const [parent] = filePaths;
    if (!parent) return;
    await write();
    const folder = await saveZips(parent, agent);
    if (!chatApps()[agent]) await access.set(agent, {});
    shell.showItemInFolder(folder);
  };

  let last: Promise<unknown> = Promise.resolve();
  const inTurn = (work: () => Promise<unknown>) => {
    const next = last.then(work).then(list);
    last = next.catch(() => undefined);
    return next;
  };

  ipcMain.handle("chat-apps:list", () => inTurn(async () => undefined));
  ipcMain.handle("chat-apps:connect", (_event, agent: AgentId) => inTurn(() => connect(agent)));
  ipcMain.handle("chat-apps:disconnect", (_event, agent: AgentId) => inTurn(() => disconnect(agent)));
  ipcMain.handle("chat-apps:set-asks", (_event, agent: AgentId, asks: boolean) =>
    inTurn(async () => chatApps()[agent] && (await access.set(agent, { asks: asks === true }))),
  );
  ipcMain.handle("chat-apps:save-zip", (_event, agent: AgentId) => inTurn(() => save(agent)));
}
