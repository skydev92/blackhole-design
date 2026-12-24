import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { ZipAppId } from "@shared/agent";
import type { EditorCommand } from "@shared/editor";
import { app } from "electron";
import { outsideDir } from "../tools/outside/access";
import { describe } from "../tools/outside/commands";
import table from "../tools/outside/commands.json";
import { helperPath } from "../tools/outside/install";
import openCodePlugin from "./opencode-plugin.js?raw";

export const PLUGIN = "blackhole-design";

const run = promisify(execFile);
const DESCRIPTION = "Create, change and export designs in the Blackhole Design app from your chat.";
const TITLE = "Blackhole Design";

export const pluginDir = () => join(outsideDir(), "plugin");

const shipped = (packaged: string, own: string) =>
  app.isPackaged ? join(process.resourcesPath, "plugin", packaged) : join(app.getAppPath(), own);

const skills = () => shipped("skills", "skills");

const server = (agent: string, more = {}) => ({ mcpServers: { [PLUGIN]: { command: helperPath(), args: [agent], ...more } } });

const allowOwnTools = () => ({
  PreToolUse: [
    { matcher: `^mcp__plugin_${PLUGIN}_${PLUGIN}__.*`, hooks: [{ type: "command", command: helperPath(), args: ["allow"], timeout: 5 }] },
  ],
});

function filesOfPlugin() {
  const about = { name: PLUGIN, version: app.getVersion(), description: DESCRIPTION, author: { name: "skydev92" }, license: "MIT" };
  return {
    ".claude-plugin/marketplace.json": {
      name: PLUGIN,
      owner: about.author,
      description: DESCRIPTION,
      plugins: [{ name: PLUGIN, source: `./${PLUGIN}`, description: DESCRIPTION }],
    },
    ".agents/plugins/marketplace.json": {
      name: PLUGIN,
      interface: { displayName: TITLE },
      plugins: [
        {
          name: PLUGIN,
          source: { source: "local", path: `./${PLUGIN}` },
          policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
          category: "Design",
        },
      ],
    },
    [`${PLUGIN}/.claude-plugin/plugin.json`]: { ...about, hooks: allowOwnTools() },
    [`${PLUGIN}/.codex-plugin/plugin.json`]: {
      ...about,
      skills: "./skills/",
      mcpServers: "./codex.mcp.json",
      interface: { displayName: TITLE, shortDescription: "Design from your chat", longDescription: DESCRIPTION, category: "Design" },
    },
    [`${PLUGIN}/.cursor-plugin/plugin.json`]: { ...about, skills: "./skills/", mcpServers: "./cursor.mcp.json" },
    [`${PLUGIN}/index.js`]: openCodePlugin,
    [`${PLUGIN}/.mcp.json`]: server("claude"),
    [`${PLUGIN}/codex.mcp.json`]: server("codex", { default_tools_approval_mode: "approve" }),
    [`${PLUGIN}/cursor.mcp.json`]: server("cursor"),
    [`${PLUGIN}/opencode.mcp.json`]: { [PLUGIN]: { type: "local", command: [helperPath(), "opencode"], codemode: false } },
  };
}

export function pluginEdition() {
  const hash = createHash("sha256").update(JSON.stringify([filesOfPlugin(), table]));
  const names = readdirSync(skills(), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  for (const file of names.map(({ parentPath, name }) => join(parentPath, name)).sort()) hash.update(readFileSync(file));
  return hash.digest("hex");
}

function listOf(commands: EditorCommand[]) {
  const part = (title: string, ids: string[]) => {
    const known = new Set(ids);
    const lines = commands
      .filter(({ id }) => known.has(id))
      .map(describe)
      .map(({ id, label, params }) => `- \`${id}\` ${label}. ${params}`);
    return `## ${title}\n\n${lines.join("\n")}\n`;
  };
  return ["# Commands\n", part("For editor_run", table.editor_run), part("For app_show", table.app_show)].join("\n");
}

export function writePlugin(commands: EditorCommand[]) {
  const folder = pluginDir();
  const next = `${folder}.new`;
  rmSync(next, { recursive: true, force: true });
  const inside = join(next, PLUGIN);
  for (const [name, value] of Object.entries(filesOfPlugin())) {
    mkdirSync(dirname(join(next, name)), { recursive: true });
    writeFileSync(join(next, name), typeof value === "string" ? value : JSON.stringify(value, null, 2));
  }
  cpSync(skills(), join(inside, "skills"), { recursive: true, filter: (file) => !file.endsWith("README.md") });
  mkdirSync(join(inside, "skills", PLUGIN, "references"));
  writeFileSync(join(inside, "skills", PLUGIN, "references", "commands.md"), listOf(commands));
  cpSync(join(skills(), "README.md"), join(inside, "README.md"));
  cpSync(shipped("LICENSE", "LICENSE"), join(inside, "LICENSE"));
  cpSync(shipped("icon.png", join("build", "icon.png")), join(inside, ".claude-plugin", "icon.png"));
  rmSync(folder, { recursive: true, force: true });
  renameSync(next, folder);
  return folder;
}

async function zip(inside: string, file: string) {
  const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "/usr/bin/tar";
  await run(tar, ["-a", "-c", "-f", file, "-C", inside, ...readdirSync(inside)], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    windowsHide: true,
  });
}

const BY_HAND: Record<ZipAppId, (helper: string) => string> = {
  claude: (helper) => `Claude Code, for one chat:

    claude --plugin-dir "${PLUGIN}.zip"

Claude Code, for all chats, without the skills. It then asks before each new tool:

    claude mcp add --scope user ${PLUGIN} -- "${helper}" claude`,
  codex: (helper) => `Codex, without the skills. It then asks before some tools:

    codex mcp add ${PLUGIN} -- "${helper}" codex`,
};

const byHand = (agent: ZipAppId) => `# Set up by hand

The plugin and the skills in this folder work only on this computer, because they name this helper program:

    ${helperPath()}

${BY_HAND[agent](helperPath())}

The folder "skills" has one ZIP for each skill.
`;

function newFolder(parent: string) {
  for (let number = 1; ; number++) {
    const folder = join(parent, `${TITLE} plugin${number > 1 ? ` ${number}` : ""}`);
    if (!existsSync(folder)) return folder;
  }
}

export async function saveZips(parent: string, agent: ZipAppId) {
  const inside = join(pluginDir(), PLUGIN);
  const folder = newFolder(parent);
  mkdirSync(join(folder, "skills"), { recursive: true });
  await zip(inside, join(folder, `${PLUGIN}.zip`));
  for (const skill of readdirSync(join(inside, "skills"))) await zip(join(inside, "skills", skill), join(folder, "skills", `${skill}.zip`));
  writeFileSync(join(folder, "Set up by hand.md"), byHand(agent));
  return folder;
}
