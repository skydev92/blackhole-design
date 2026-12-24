import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { AGENTS, type AgentId } from "@shared/agent";
import { app } from "electron";
import { PROGRAMS } from "./programs";

const run = promisify(execFile);
const windows = process.platform === "win32";

export type Launch = { file: string; args: string[]; env: NodeJS.ProcessEnv };

const PLACES = ["XDG_CONFIG_HOME", "CURSOR_CONFIG_DIR", "OPENCODE_CONFIG_DIR"] as const;

export type SettingsPlaces = Partial<Record<(typeof PLACES)[number], string>>;

export async function settingsPlaces(): Promise<SettingsPlaces> {
  if (windows || !process.env.SHELL) return process.env;
  const print = PLACES.map((name) => `printf "\\n__${name}__%s\\n" "$${name}"`).join("; ");
  try {
    const { stdout } = await run(process.env.SHELL, ["-ilc", print], { timeout: 5000 });
    return Object.fromEntries(PLACES.map((name) => [name, new RegExp(`__${name}__(.*)`).exec(stdout)?.[1]]));
  } catch {
    return process.env;
  }
}

let searchPath: Promise<string> | undefined;

async function readSearchPath() {
  const inherited = process.env.PATH ?? "";
  const home = homedir();
  const local = process.env.LOCALAPPDATA ?? join(home, "AppData", "Local");
  const extra = windows
    ? [
        join(process.env.APPDATA ?? join(home, "AppData", "Roaming"), "npm"),
        join(local, "Programs", "OpenAI", "Codex", "bin"),
        join(local, "cursor-agent"),
        join(home, ".local", "bin"),
        join(home, ".opencode", "bin"),
      ]
    : [join(home, ".local", "bin"), join(home, ".claude", "local"), join(home, ".opencode", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  let login = "";
  if (!windows && process.env.SHELL) {
    try {
      const { stdout } = await run(process.env.SHELL, ["-ilc", 'printf "\\n__PATH__%s\\n" "$PATH"'], { timeout: 5000 });
      login = /__PATH__(.*)/.exec(stdout)?.[1] ?? "";
    } catch {
      login = "";
    }
  }
  return [...new Set([...inherited.split(delimiter), ...login.split(delimiter), ...extra].filter(Boolean))].join(delimiter);
}

function behindShim(agent: AgentId, folder: string) {
  const modules = basename(folder) === ".bin" ? dirname(folder) : join(folder, "node_modules");
  const { besideShim, inNodeModules } = PROGRAMS[agent];
  return besideShim?.(folder) ?? [inNodeModules?.(modules) ?? ""];
}

export async function findAgent(agent: AgentId): Promise<Launch | undefined> {
  searchPath ??= readSearchPath();
  const path = await searchPath;
  const env = { ...process.env, PATH: path };
  const { command } = PROGRAMS[agent];
  for (const dir of path.split(delimiter)) {
    const plain = join(dir, command + (windows ? ".exe" : ""));
    if (existsSync(plain)) return { file: plain, args: [], env };
    if (windows && existsSync(join(dir, `${command}.cmd`))) {
      const [file, ...args] = behindShim(agent, dir);
      if (file && existsSync(file)) return { file, args, env };
    }
  }
  return undefined;
}

export function forgetSearchPath() {
  searchPath = undefined;
}

export function workspace() {
  const dir = join(app.getPath("userData"), "agent-workspace");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export async function readOutput(launch: Launch, args: string[]) {
  const { stdout } = await run(launch.file, [...launch.args, ...args], {
    cwd: workspace(),
    env: launch.env,
    timeout: 20000,
    windowsHide: true,
  });
  return stdout;
}

export const notSupported = (agent: AgentId) =>
  `This version of ${AGENTS[agent].name} is not supported. Update ${AGENTS[agent].name} or this app, then try again.`;

export async function readVersion(agent: AgentId, launch: Launch) {
  const version = /\d[\w.-]*/.exec(await readOutput(launch, ["--version"]))?.[0] ?? "";
  if (PROGRAMS[agent].isSupported?.(version) === false) throw new Error(notSupported(agent));
  return version;
}

export function startAgent(launch: Launch, args: string[], env: NodeJS.ProcessEnv = {}, ownGroup = false) {
  return spawn(launch.file, [...launch.args, ...args], {
    cwd: workspace(),
    env: { ...launch.env, ...env },
    windowsHide: true,
    detached: ownGroup && !windows,
  });
}

export function onJsonLines(child: ChildProcessWithoutNullStreams, listener: (message: Record<string, unknown>) => void) {
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (!line.startsWith("{")) return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    listener(message);
  });
}

export function stopAgent(child: ChildProcessWithoutNullStreams) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  if (windows) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => undefined);
  else {
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 2000).unref();
  }
}

export function stopGroup(child: ChildProcessWithoutNullStreams) {
  const { pid } = child;
  if (windows || !pid) return stopAgent(child);
  const send = (signal: NodeJS.Signals) => {
    try {
      process.kill(-pid, signal);
    } catch (error) {
      if (!["ESRCH", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    }
  };
  send("SIGTERM");
  setTimeout(() => send("SIGKILL"), 2000).unref();
}
