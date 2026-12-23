import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const TARGETS = {
  darwin: { "mac-x64": "x86_64-apple-darwin", "mac-arm64": "aarch64-apple-darwin" },
  win32: { "win-x64": "x86_64-pc-windows-msvc" },
}[process.platform];
if (!TARGETS) throw new Error("The helper is built on macOS or Windows.");

const name = process.platform === "win32" ? "blackhole-design-mcp.exe" : "blackhole-design-mcp";
for (const [folder, target] of Object.entries(TARGETS)) {
  const { status, error } = spawnSync("cargo", ["build", "--locked", "--release", "--target", target], { cwd: here, stdio: "inherit" });
  if (error) throw error;
  if (status !== 0) throw new Error(`cargo ended with code ${status}`);
  mkdirSync(join(here, "dist", folder), { recursive: true });
  cpSync(join(here, "target", target, "release", name), join(here, "dist", folder, name));
}

const { packages } = JSON.parse(execFileSync("cargo", ["metadata", "--locked", "--format-version", "1"], { cwd: here, encoding: "utf8" }));
for (const { name: crate, version, source, manifest_path: manifest } of packages) {
  if (!source) continue;
  const folder = dirname(manifest);
  for (const file of readdirSync(folder).filter((file) => /^(LICEN[CS]E|COPYING|UNLICENSE)/i.test(file)))
    cpSync(join(folder, file), join(here, "dist", "licenses", `${crate}-${version}`, file));
}
