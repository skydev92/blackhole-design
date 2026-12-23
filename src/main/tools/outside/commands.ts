import type { EditorCommand } from "@shared/editor";
import type { CommandPolicy, Step } from "../commands";
import table from "./commands.json";
import type { CallFiles } from "./files";

const RUN = new Set(table.editor_run);
const SHOW = new Set(table.app_show);

const REASONS = new Map([
  ...Object.entries(table.tools).flatMap(([tool, ids]) => ids.map((id) => [id, `Use the tool ${tool} for this.`] as const)),
  ...Object.entries(table.closed).flatMap(([reason, ids]) => ids.map((id) => [id, reason] as const)),
]);

const COPIES: Record<string, string[]> = {
  "edit.paste": ["edit.copy", "edit.cut"],
  "edit.pasteOver": ["edit.copy", "edit.cut"],
  "edit.pasteReplace": ["edit.copy", "edit.cut"],
  "edit.pasteProperties": ["edit.copyProperties"],
  "fill.paste": ["fill.copy"],
  "stroke.paste": ["stroke.copy"],
  "effect.paste": ["effect.copy"],
};

const refuses = (id: string) =>
  RUN.has(id) ? undefined : SHOW.has(id) ? "Use the tool app_show for this." : (REASONS.get(id) ?? "Find the command first.");

const WITH_FILES = new Set([
  "board.mindMapImage",
  "board.setTapePattern",
  "board.tape",
  "codeConnect.import",
  "file.import",
  "image.matchSourceRenditions",
  "inspect.compare",
  "library.add",
  "text.loadFont",
  "variable.import",
]);

function withFile<T extends object>(params: T, files: CallFiles | undefined): T {
  if (!("path" in params) || !files || String(params.path).startsWith("builtin:")) return params;
  if (/^[a-z][a-z+.-]+:\/\//i.test(String(params.path))) throw new Error("Only files on this computer can be used, not web addresses.");
  return { ...params, path: files.readable(params.path) };
}

function withTokens<T extends object>(params: T, files: CallFiles | undefined): T {
  if (!("variables" in params) || typeof params.variables !== "string" || /^\s*{/.test(params.variables)) return params;
  return { ...params, variables: withFile({ path: params.variables }, files).path };
}

function checkStep({ command, params }: Step, before: Step[]) {
  const copies = COPIES[command];
  const svg = command === "edit.pasteReplace" && "svg" in params && typeof params.svg === "string" && params.svg.trim();
  if (copies && !svg && !before.some((step) => copies.includes(step.command)))
    throw new Error(`${command} needs ${copies[0]} before it in the same call, because the person may have copied something else.`);
  if ("language" in params && String(params.language).startsWith("plugin:"))
    throw new Error("Plugins run code from other people, so chats cannot use them.");
}

const IMPORTS =
  "{path (.svg, .csv, .figcraft, .fig, .jam, .xd, .json from the Figma API, or a picture), x?, y?, target? (an image: fills this layer), width? (an image)}: an SVG becomes a frame that can be edited, a CSV a table on a board, and the pages of a design file are added to this design";

export const describe = (command: EditorCommand) => (command.id === "file.import" ? { ...command, params: IMPORTS } : command);

export const runCommands = (files?: CallFiles): CommandPolicy => ({
  refuses,
  describe,
  toolFor: (id) => (SHOW.has(id) ? "app_show" : undefined),
  prepare: (steps) =>
    steps.map((step, place) => {
      checkStep(step, steps.slice(0, place));
      if (!WITH_FILES.has(step.command)) return step;
      const params = withTokens(withFile(step.params, files), files);
      const more = "files" in params && Array.isArray(params.files) ? { files: params.files.map((file) => withFile(file, files)) } : {};
      return { ...step, params: { ...params, ...more } };
    }),
});

export function readShown(command: string) {
  if (!SHOW.has(command))
    throw new Error(`app_show cannot run ${command}. ${RUN.has(command) ? "Use editor_run for this." : refuses(command)}`);
  return command;
}
