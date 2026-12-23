import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import type { AgentId } from "@shared/agent";
import { app } from "electron";

const run = promisify(execFile);
const windows = process.platform === "win32";
const COMMANDS: Record<AgentId, string> = { codex: "codex", claude: "claude" };

export type Launch = { file: string; args: string[]; env: NodeJS.ProcessEnv };

let searchPath: Promise<string> | undefined;

async function readSearchPath() {
  const inherited = process.env.PATH ?? "";
  const home = homedir();
  const extra = windows
    ? [
        join(process.env.APPDATA ?? join(home, "AppData", "Roaming"), "npm"),
        join(process.env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Programs", "OpenAI", "Codex", "bin"),
        join(home, ".local", "bin"),
      ]
    : [join(home, ".local", "bin"), join(home, ".claude", "local"), "/opt/homebrew/bin", "/usr/local/bin"];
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

function windowsExecutable(agent: AgentId, shim: string) {
  const folder = dirname(shim);
  const modules = basename(folder) === ".bin" ? dirname(folder) : join(folder, "node_modules");
  if (agent === "claude") return join(modules, "@anthropic-ai", "claude-code", "bin", "claude.exe");
  const root = join(modules, "@openai", "codex");
  if (!existsSync(root)) return "";
  const [arch, triple] = process.arch === "arm64" ? ["arm64", "aarch64-pc-windows-msvc"] : ["x64", "x86_64-pc-windows-msvc"];
  const places = [join(realpathSync(root), "node_modules"), modules];
  return places.map((place) => join(place, "@openai", `codex-win32-${arch}`, "vendor", triple, "bin", "codex.exe")).find(existsSync) ?? "";
}

export async function findAgent(agent: AgentId): Promise<Launch | undefined> {
  searchPath ??= readSearchPath();
  const path = await searchPath;
  const env = { ...process.env, PATH: path };
  for (const dir of path.split(delimiter)) {
    const plain = join(dir, COMMANDS[agent] + (windows ? ".exe" : ""));
    if (existsSync(plain)) return { file: plain, args: [], env };
    if (windows && existsSync(join(dir, `${COMMANDS[agent]}.cmd`))) {
      const file = windowsExecutable(agent, join(dir, `${COMMANDS[agent]}.cmd`));
      if (file && existsSync(file)) return { file, args: [], env };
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

export function startAgent(launch: Launch, args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawn(launch.file, [...launch.args, ...args], { cwd: workspace(), env: { ...launch.env, ...env }, windowsHide: true });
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
