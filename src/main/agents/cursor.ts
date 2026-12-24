import { existsSync, realpathSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { app } from "electron";
import { type AcpAgent, EDITOR_SERVER } from "./acp";
import { readOutput, workspace } from "./launch";
import { INSTRUCTIONS } from "./runner";

const PERMISSIONS = {
  allow: [`Mcp(${EDITOR_SERVER}:*)`],
  deny: ["Shell(*)", "Read(**)", "Write(**)", "WebFetch(*)"],
};

const HOOKS = {
  version: 1,
  hooks: {
    preToolUse: [{ matcher: "^(?!MCP:(editor_|project_|offer_codex$))", command: `echo '{"permission":"deny"}'`, failClosed: true }],
  },
};

const RULE = `---
description: Blackhole Design
alwaysApply: true
---
The open design is only in the MCP server ${EDITOR_SERVER}. Call its tools directly. Commands, files, the web and all other servers, also those of other design tools, are blocked, so do not try them.

${INSTRUCTIONS}
`;

const ownFolder = () => join(app.getPath("userData"), "cursor");

const projects = () => join(ownFolder(), "projects");

const projectOf = (folder: string) =>
  join(
    projects(),
    realpathSync(folder)
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, ""),
  );

async function write(folder: string, name: string, text: string) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, name), text);
}

export const CURSOR: AcpAgent = {
  id: "cursor",
  args: ["acp", "--trust"],
  sharesFolder: true,
  sharesModel: true,
  env: () => ({ CURSOR_CONFIG_DIR: ownFolder(), CURSOR_DATA_DIR: ownFolder() }),
  isSupported: (version) => /^20\d\d\.\d+\.\d+/.test(version),
  isSignedIn: async (launch) => JSON.parse(await readOutput(launch, ["status", "--format", "json"])).isAuthenticated === true,
  async lock(startFolder) {
    const rules = join(startFolder, ".cursor");
    await rm(projects(), { recursive: true, force: true });
    await write(rules, "cli.json", JSON.stringify({ permissions: PERMISSIONS }));
    await write(join(rules, "rules"), "blackhole-design.mdc", RULE);
    await write(join(projectOf(startFolder), ".cursor"), "hooks.json", JSON.stringify(HOOKS));
  },
  isLocked: () => existsSync(join(projectOf(workspace()), ".workspace-trusted")),
  startModel: (models) => models.find((id) => /^composer-2\.5\b/.test(id)),
  failureText: /^\n\n(Please sign in|Upgrade your plan|Add a payment method|Check your settings|Error: )/,
};
