import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { AgentId, SetupStep } from "@shared/agent";
import { app, shell } from "electron";
import { findAgent, type Launch } from "./launch";

const INSTALL_PAGES: Record<AgentId, string> = {
  codex: "https://developers.openai.com/codex/cli",
  claude: "https://code.claude.com/docs/en/setup",
};
const SIGN_IN: Record<AgentId, string> = { codex: "login", claude: "auth login" };

const run = promisify(execFile);
const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

const batch = (text: string) => text.replaceAll("%", "%%");

function signInScript(agent: AgentId, { file, env }: Launch) {
  const command = SIGN_IN[agent];
  if (process.platform !== "win32") return `#!/bin/sh\nexport PATH=${quote(env.PATH ?? "")}\n${quote(file)} ${command}\n`;
  return ["@echo off", "chcp 65001 >nul", `"${batch(file)}" ${command}`, "pause", ""].join("\r\n");
}

async function openTerminal(agent: AgentId, launch: Launch) {
  const windows = process.platform === "win32";
  const folder = join(app.getPath("userData"), "sign-in");
  mkdirSync(folder, { recursive: true });
  const script = join(folder, `${agent}.${windows ? "cmd" : "command"}`);
  writeFileSync(script, signInScript(agent, launch), { mode: 0o755 });
  if (!windows) return void (await run("open", ["-a", "Terminal", script]));
  const failure = await shell.openPath(script);
  if (failure) throw new Error(failure);
}

export async function connectAgent(agent: AgentId, step: SetupStep) {
  const launch = step === "sign-in" ? await findAgent(agent) : undefined;
  if (launch) await openTerminal(agent, launch);
  else await shell.openExternal(INSTALL_PAGES[agent]);
}
