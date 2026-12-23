import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const upstream = JSON.parse(readFileSync(join(here, "upstream.json"), "utf8"));
const work = resolve(process.env.ENGINE_WORK_DIR ?? join(here, ".work"));
const source = join(work, "photocraft");
const target = join(work, "target");
const tools = join(work, "tools");
const dist = join(here, "dist");
const overlay = join(here, "overlay");
const patchDir = join(here, "patches");
const patches = readdirSync(patchDir)
  .filter((name) => name.endsWith(".patch"))
  .sort();

function run(command, args, options = {}) {
  console.log(`> ${command} ${args.join(" ")}`);
  const { status, error } = spawnSync(command, args, { stdio: "inherit", ...options });
  if (error) throw error;
  if (status !== 0) throw new Error(`${command} ended with code ${status}`);
}

const fast = process.argv.includes("--fast");
const fastProfile = { CARGO_PROFILE_WASM_RELEASE_OPT_LEVEL: "1", CARGO_PROFILE_WASM_RELEASE_LTO: "off" };
const toolchain = {
  ...process.env,
  RUSTUP_TOOLCHAIN: process.env.RUSTUP_TOOLCHAIN ?? "stable",
  CARGO_TARGET_DIR: target,
  ...(fast ? fastProfile : {}),
};

function readGit(args, env = {}) {
  return execFileSync("git", args, { env: { ...process.env, ...env }, encoding: "utf8" }).trim();
}

function prepareSource() {
  mkdirSync(work, { recursive: true });
  if (!existsSync(join(source, ".git"))) {
    mkdirSync(source, { recursive: true });
    readGit(["-C", source, "init", "--quiet"]);
    readGit(["-C", source, "remote", "add", "origin", upstream.repository]);
  }
  if (readGit(["-C", source, "status", "--porcelain", "--untracked-files=no"])) {
    throw new Error(`${source} has changes that are not committed. Commit or remove them first.`);
  }
  run("git", ["-C", source, "fetch", "--quiet", "--depth", "1", "origin", upstream.commit]);
  const index = { GIT_INDEX_FILE: join(work, "patched.index") };
  const author = {
    GIT_AUTHOR_NAME: "engine",
    GIT_AUTHOR_EMAIL: "engine@localhost",
    GIT_COMMITTER_NAME: "engine",
    GIT_COMMITTER_EMAIL: "engine@localhost",
  };
  readGit(["-C", source, "read-tree", upstream.commit], index);
  for (const patch of patches) readGit(["-C", source, "apply", "--cached", "--whitespace=nowarn", join(patchDir, patch)], index);
  readGit([`--git-dir=${join(source, ".git")}`, `--work-tree=${overlay}`, "-C", overlay, "add", "--ignore-removal", "."], index);
  const tree = readGit(["-C", source, "write-tree"], index);
  const patched = readGit(["-C", source, "commit-tree", tree, "-p", upstream.commit, "-m", "Blackhole Photo changes"], author);
  readGit(["-C", source, "checkout", "--quiet", "--no-overwrite-ignore", "--detach", patched]);
}

prepareSource();

const bindgen = join(tools, "bin", process.platform === "win32" ? "wasm-bindgen.exe" : "wasm-bindgen");
if (!existsSync(bindgen)) {
  run("cargo", ["install", "wasm-bindgen-cli", "--version", upstream.wasmBindgen, "--locked", "--root", tools], { env: toolchain });
}

run(
  "cargo",
  [
    "build",
    "--locked",
    "--jobs",
    String(Math.max(1, Math.floor(availableParallelism() * 0.75))),
    "--target",
    "wasm32-unknown-unknown",
    "--profile",
    "wasm-release",
    "-p",
    "photocraft-web",
    "--features",
    "heif",
  ],
  { cwd: source, env: toolchain },
);

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "licenses"), { recursive: true });
run(bindgen, [
  "--target",
  "web",
  "--no-typescript",
  "--weak-refs",
  "--out-dir",
  dist,
  join(target, "wasm32-unknown-unknown", "wasm-release", "photocraft-web.wasm"),
]);

const wasm = join(dist, "photocraft-web_bg.wasm");
if (!fast) {
  run(process.execPath, [join(here, "..", "node_modules", "binaryen", "bin", "wasm-opt"), "-O2", "--all-features", wasm, "-o", wasm]);
}

const loader = '<link rel="stylesheet" href="./ask.css" /><script type="module" src="./start.js"></script>';
const page = readFileSync(join(source, "apps", "photocraft-web", "index.html"), "utf8");
const trunkLink = /<link data-trunk rel="rust"[^>]*\/>/;
if (!trunkLink.test(page)) throw new Error("The upstream page no longer has the expected Trunk link.");
writeFileSync(
  join(dist, "index.html"),
  page
    .replace(trunkLink, loader)
    .replaceAll("PhotoCraft", "the editor")
    .replace(/<title>.*<\/title>/, "<title>Blackhole Photo</title>"),
);
cpSync(join(here, "page"), dist, { recursive: true });
const notices = ["LICENSE-MIT", "LICENSE-APACHE", "NOTICE", "ATTRIBUTION.md"];
const assetLicenses = readGit(["-C", source, "ls-files", "assets/**/LICENSE*", "assets/**/OFL*", "crates/**/LICENSE*"]).split("\n");
for (const name of [...notices, ...assetLicenses]) cpSync(join(source, name), join(dist, "licenses", name));

const sha256 = createHash("sha256").update(readFileSync(wasm)).digest("hex");
writeFileSync(join(dist, "manifest.json"), `${JSON.stringify({ ...upstream, patches, fast, sha256 }, null, 2)}\n`);
console.log(`Engine ready: ${dist} (${sha256.slice(0, 12)})`);
