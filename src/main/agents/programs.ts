import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { AgentId } from "@shared/agent";

type Program = {
  command: string;
  installPage: string;
  signIn: string;
  inNodeModules?: (modules: string) => string;
  besideShim?: (folder: string) => string[] | undefined;
  isSupported?: (version: string) => boolean;
};

function codexInNodeModules(modules: string) {
  const root = join(modules, "@openai", "codex");
  if (!existsSync(root)) return "";
  const [arch, triple] = process.arch === "arm64" ? ["arm64", "aarch64-pc-windows-msvc"] : ["x64", "x86_64-pc-windows-msvc"];
  const places = [join(realpathSync(root), "node_modules"), modules];
  return places.map((place) => join(place, "@openai", `codex-win32-${arch}`, "vendor", triple, "bin", "codex.exe")).find(existsSync) ?? "";
}

const openCodeInNodeModules = (modules: string) =>
  [join("@opencode", "cli"), "opencode-ai"].map((name) => join(modules, name, "bin", "opencode.exe")).find(existsSync) ?? "";

function cursorBesideShim(folder: string) {
  const versions = join(folder, "versions");
  if (!existsSync(versions)) return undefined;
  const newest = readdirSync(versions)
    .filter((name) => /^\d+\.\d+\.\d+-[\w-]+$/.test(name))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .map((name) => ["node.exe", "index.js"].map((file) => join(versions, name, file)));
  return newest.find((files) => files.every(existsSync));
}

export const PROGRAMS: Record<AgentId, Program> = {
  codex: {
    command: "codex",
    installPage: "https://developers.openai.com/codex/cli",
    signIn: "login",
    inNodeModules: codexInNodeModules,
  },
  claude: {
    command: "claude",
    installPage: "https://code.claude.com/docs/en/setup",
    signIn: "auth login",
    inNodeModules: (modules) => join(modules, "@anthropic-ai", "claude-code", "bin", "claude.exe"),
  },
  cursor: {
    command: "cursor-agent",
    installPage: "https://cursor.com/cli",
    signIn: "login",
    besideShim: cursorBesideShim,
    isSupported: (version) => /^20\d\d\.\d+\.\d+/.test(version),
  },
  opencode: {
    command: "opencode",
    installPage: "https://opencode.ai/docs/",
    signIn: "--standalone auth login",
    inNodeModules: openCodeInNodeModules,
    isSupported: (version) => !/^(1\.|0\.[1-9]|0\.0\.[1-9])/.test(version),
  },
};
