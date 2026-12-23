import type { EditorCommand } from "@shared/editor";

const ALLOWED = [
  /^(align|arrange|board|bool|component|design|distribute|effect|fill|frame|grid|guide|image|instance|layers|layout|motion|node)\./,
  /^(object|page|proto|responsive|section|select|selection|shape|stroke|style|text|transform|variable|vector)\./,
  /^edit\.(delete|duplicate|duplicateAsInstances|findReplace)$/,
  /^inspect\.(contrast|designContext|properties)$/,
];
const BLOCKED = [
  /copy|export|import|paste/i,
  /^board\.(emote|grid|linkPreview|mindMapImage|moreShapes|openLink|people|setTapePattern|sticker|tape|timer|vote)/,
  /^component\.(goToMain|multiEditVariants|playground|returnToInstance)$/,
  /^image\.(applySource|data|editIn|matchSource|place|replace|syncEdits)/,
  /^motion\.audio/,
  /^object\.(restoreThumbnail|setThumbnail)$/,
  /^proto\.(closePreview|link|present|preview)/,
  /^text\.(clearStandIn|edit\.|endPreview|loadFont|openLink|preview|rescanFonts|standIn)/,
  /^variable\.suggest$/,
  /^vector\.(edit\.|generate)/,
];
const MAX_RESULTS = 12;

export type Step = { command: string; params: object };

export type CommandPolicy = {
  refuses(id: string): string | undefined;
  toolFor?(id: string): string | undefined;
  prepare?(steps: Step[]): Step[];
  describe?(command: EditorCommand): EditorCommand;
};

const isAllowed = (id: string) => ALLOWED.some((pattern) => pattern.test(id)) && !BLOCKED.some((pattern) => pattern.test(id));

export const CHAT_COMMANDS: CommandPolicy = {
  refuses: (id) => (isAllowed(id) ? undefined : "The person can use the editor's own menus for this."),
};

export function searchCommands(commands: EditorCommand[], search: string, policy: CommandPolicy) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const score = ({ id, label, menu, params }: EditorCommand) => {
    const name = `${id} ${label}`.toLowerCase();
    const more = `${menu ?? ""} ${params}`.toLowerCase();
    return words.reduce(
      (total, word) => total + (id.toLowerCase() === word ? 9 : name.includes(word) ? 3 : more.includes(word) ? 1 : 0),
      0,
    );
  };
  return commands
    .map((command) => policy.describe?.(command) ?? command)
    .filter(({ id }) => !policy.refuses(id) || policy.toolFor?.(id))
    .map((command) => ({ command, points: score(command) }))
    .filter(({ points }) => points > 0)
    .sort((a, b) => b.points - a.points)
    .slice(0, MAX_RESULTS)
    .map(({ command: { id, label, params } }) => ({ id, label, params, tool: policy.toolFor?.(id) }));
}

function readsFile(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  if ("type" in value && value.type === "image" && ("path" in value || "data" in value || "url" in value)) return true;
  return Object.values(value).some(readsFile);
}

export function whyRefused(command: string, params: object, policy: CommandPolicy) {
  const refusal = policy.refuses(command);
  if (refusal) return `${command} is not available to you. ${refusal}`;
  if (readsFile(params)) return "You cannot read image files or web addresses. Use an image that is already in the design.";
  return undefined;
}
