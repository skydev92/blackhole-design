import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { AgentId } from "@shared/agent";

type Program = { command: string; installPage: string; signIn: string; inNodeModules?: (modules: string) => string };

function codexInNodeModules(modules: string) {
  const root = join(modules, "@openai", "codex");
  if (!existsSync(root)) return "";
  const [arch, triple] = process.arch === "arm64" ? ["arm64", "aarch64-pc-windows-msvc"] : ["x64", "x86_64-pc-windows-msvc"];
  const places = [join(realpathSync(root), "node_modules"), modules];
  return places.map((place) => join(place, "@openai", `codex-win32-${arch}`, "vendor", triple, "bin", "codex.exe")).find(existsSync) ?? "";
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
  cursor: { command: "cursor-agent", installPage: "https://cursor.com/cli", signIn: "login" },
  opencode: { command: "opencode", installPage: "https://opencode.ai/docs/", signIn: "--standalone auth login" },
};
