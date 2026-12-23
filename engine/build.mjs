import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const upstream = JSON.parse(readFileSync(join(here, "upstream.json"), "utf8"));
const work = resolve(process.env.ENGINE_WORK_DIR ?? join(here, ".work"));
const source = join(work, "figcraft");
const target = join(work, "target");
const tools = join(work, "tools", `wasm-bindgen-${upstream.wasmBindgen}`);
const dist = join(here, "dist");
const overlay = join(here, "overlay");
const patchDir = join(here, "patches");
const fonts = join(work, "craft-fonts");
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
const fastProfile = {
  CARGO_PROFILE_WEB_RELEASE_OPT_LEVEL: "1",
  CARGO_PROFILE_WEB_RELEASE_LTO: "off",
  CARGO_PROFILE_WEB_RELEASE_CODEGEN_UNITS: "16",
};
const toolchain = {
  ...process.env,
  RUSTUP_TOOLCHAIN: process.env.RUSTUP_TOOLCHAIN ?? "stable",
  CARGO_TARGET_DIR: target,
  CRAFT_FONTS_DIR: fonts,
  ...(fast ? fastProfile : {}),
};

function readGit(args, env = {}) {
  return execFileSync("git", args, { env: { ...process.env, ...env }, encoding: "utf8" }).trim();
}

function fetchCommit(directory, { repository, commit }) {
  if (!existsSync(join(directory, ".git"))) {
    mkdirSync(directory, { recursive: true });
    readGit(["-C", directory, "init", "--quiet"]);
    readGit(["-C", directory, "config", "core.autocrlf", "false"]);
    readGit(["-C", directory, "remote", "add", "origin", repository]);
  }
  if (readGit(["-C", directory, "status", "--porcelain", "--untracked-files=no"])) {
    throw new Error(`${directory} has changes that are not committed. Commit or remove them first.`);
  }
  run("git", ["-C", directory, "fetch", "--quiet", "--depth", "1", "origin", commit]);
}

function prepareSource() {
  fetchCommit(fonts, upstream.fonts);
  readGit(["-C", fonts, "checkout", "--quiet", "--detach", upstream.fonts.commit]);
  fetchCommit(source, upstream);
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
  const patched = readGit(["-C", source, "commit-tree", tree, "-p", upstream.commit, "-m", "Blackhole Design changes"], author);
  readGit(["-C", source, "checkout", "--quiet", "--no-overwrite-ignore", "--detach", patched]);
}

function commandsIn(code) {
  const constant = (name) => code.match(new RegExp(`const ${name}: &(?:'static )?str = "([^"]+)"`))?.[1];
  return [...code.matchAll(/\bspec!\(\s*(?:"([^"]+)"|([A-Z_]+)\b)/g)].map(([, id, name]) => id ?? constant(name) ?? name);
}

function checkCommands() {
  const { tools, closed, ...groups } = JSON.parse(
    readFileSync(join(here, "..", "src", "main", "tools", "outside", "commands.json"), "utf8"),
  );
  const grouped = [groups, tools, closed].flatMap((group) => Object.values(group).flat());
  const twice = grouped.filter((id, place) => grouped.indexOf(id) !== place);
  const engine = join(source, "crates", "engine", "src");
  const files = readdirSync(engine, { recursive: true }).filter((name) => name.endsWith(".rs") && !/tests?\.rs$/.test(name));
  const commands = files.flatMap((name) => commandsIn(readFileSync(join(engine, name), "utf8")));
  const missing = commands.filter((id) => !grouped.includes(id));
  if (missing.length || twice.length)
    throw new Error(`Put each command into one group of src/main/tools/outside/commands.json. No group: ${missing}. Two groups: ${twice}.`);
}

prepareSource();
checkCommands();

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
    "web-release",
    "-p",
    "figcraft-web",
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
  join(target, "wasm32-unknown-unknown", "web-release", "figcraft-web.wasm"),
]);

const wasm = join(dist, "figcraft-web_bg.wasm");
if (!fast) {
  run(process.execPath, [join(here, "..", "node_modules", "binaryen", "bin", "wasm-opt"), "-O2", "--all-features", wasm, "-o", wasm]);
}

const loader = '<link rel="stylesheet" href="./overlay.css" /><script type="module" src="./start.js"></script>';
const page = readFileSync(join(source, "apps", "figcraft-web", "index.html"), "utf8");
const trunkLink = /<link data-trunk rel="rust"[^>]*\/>/;
if (!trunkLink.test(page)) throw new Error("The upstream page no longer has the expected Trunk link.");
writeFileSync(
  join(dist, "index.html"),
  page
    .replace(trunkLink, loader)
    .replaceAll("FigCraft", "the editor")
    .replace(/<title>.*<\/title>/, "<title>Blackhole Design</title>"),
);
cpSync(join(here, "page"), dist, { recursive: true });
const notices = ["LICENSE-MIT", "LICENSE-APACHE", "NOTICE", "ATTRIBUTION.md"];
const assetLicenses = readGit(["-C", source, "ls-files", "assets/**/LICENSE*", "assets/**/OFL*", "crates/**/LICENSE*"]).split("\n");
for (const name of [...notices, ...assetLicenses]) cpSync(join(source, name), join(dist, "licenses", name));
const fontLicenses = readGit(["-C", fonts, "ls-files"])
  .split("\n")
  .filter((name) => /(LICEN[CS]E|OFL|NOTICE|COPYING)[^/]*$/i.test(name));
for (const name of fontLicenses) cpSync(join(fonts, name), join(dist, "licenses", "fonts", name));

const sha256 = createHash("sha256").update(readFileSync(wasm)).digest("hex");
writeFileSync(join(dist, "manifest.json"), `${JSON.stringify({ ...upstream, patches, fast, sha256 }, null, 2)}\n`);
console.log(`Engine ready: ${dist} (${sha256.slice(0, 12)})`);
