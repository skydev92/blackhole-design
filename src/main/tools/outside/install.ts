import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import { outsideDir, writePrivate } from "./access";

export const BACKGROUND = "--background";

const windows = process.platform === "win32";
const HELPER = windows ? "blackhole-design-mcp.exe" : "blackhole-design-mcp";
const REPLACED = `${HELPER}.old`;

export const helperPath = () => join(outsideDir(), HELPER);

function shippedHelper() {
  if (app.isPackaged) return join(process.resourcesPath, "helper", HELPER);
  return join(app.getAppPath(), "helper", "dist", `${windows ? "win" : "mac"}-${process.arch}`, HELPER);
}

function removeReplaced() {
  for (const name of readdirSync(outsideDir()).filter((name) => name.startsWith(REPLACED))) {
    try {
      rmSync(join(outsideDir(), name), { force: true });
    } catch (error) {
      if (!["EPERM", "EBUSY", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    }
  }
}

function installHelper() {
  const shipped = readFileSync(shippedHelper());
  const target = helperPath();
  if (existsSync(target) && readFileSync(target).equals(shipped)) return;
  const temporary = `${target}.tmp`;
  writeFileSync(temporary, shipped, { mode: 0o755 });
  if (windows && existsSync(target)) renameSync(target, join(outsideDir(), `${REPLACED}-${Date.now()}`));
  renameSync(temporary, target);
}

function howToOpen() {
  const data = app.commandLine.getSwitchValue("user-data-dir");
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), ...(data ? [`--user-data-dir=${data}`] : []), BACKGROUND];
  if (process.platform !== "darwin" || !app.isPackaged) return { command: process.execPath, args };
  return { command: "/usr/bin/open", args: ["-g", join(process.execPath, "../../.."), "--args", ...args] };
}

export function install(tools: object) {
  mkdirSync(outsideDir(), { recursive: true, mode: 0o700 });
  removeReplaced();
  installHelper();
  writePrivate(join(outsideDir(), "app.json"), howToOpen());
  writePrivate(join(outsideDir(), "tools.json"), tools);
}
