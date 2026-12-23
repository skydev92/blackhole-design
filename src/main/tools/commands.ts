import type { EditorCommand } from "@shared/editor";

const ALLOWED = [
  /^file\.new$/,
  /^document\.pixel$/,
  /^(filter|image|layer|paint|path|select|shape|type)\./,
  /^edit\.(assignProfile|autoAlignLayers|autoBlendLayers|clear|contentAwareFill|contentAwareScale|convertToProfile|deleteAndFillSelection)$/,
  /^edit\.(fill|findAndReplaceText|perspectiveWarp|profileInfo|puppetWarp|stroke|transform)$/,
  /^edit\.transform\./,
  /^gradient\.fill\./,
  /^(gradient|pattern|style)\.presets\.(apply|list)$/,
  /^channel\.(delete|duplicate|list|load\.slot\d+|move|new|newSpot|options|rename)$/,
  /^layerComp\.(apply|list|new|update)$/,
  /^view\.(clearGuides|deleteGuide|editGuide|moveGuide|newGuide|newGuideLayout|newGuidesFromShape)$/,
];
const BLOCKED = [
  /export|import/i,
  /applyImage|displace|matchColor|vanishingPoint/i,
  /^filter\.lastFilter$/,
  /^image\.(analysis|variables)\./,
  /^channel\.options$/,
  /^image\.(applyDataSet|calculations|duplicate)$/,
  /^layer\.(copy|paste|videoLayers\.|xmpMetadata|frame\.setContent)/,
  /^layer\.layerStyle\.(contours|copy|defaultFor|globalLight|makeDefault|paste)/,
  /^layer\.smartObjects\.(convertToLinked|edit|embed|relink|replace|reveal|save|update)/,
  /^paint\.(mixerLoad|setSymmetry|symmetry|transformSymmetry)/,
  /^path\.(copy|paste|style)/,
  /^select\.(drop|editInQuickMaskMode|float)$/,
  /^shape\.presets\.(edit|new|reset)$/,
  /^type\.(caret|editStep|font|hitTest|insertText|loadDefault|navigate|paste|saveDefault)/,
];
const MAX_RESULTS = 20;

const isAllowed = (id: string) => ALLOWED.some((pattern) => pattern.test(id)) && !BLOCKED.some((pattern) => pattern.test(id));

export function searchCommands(commands: EditorCommand[], search: string) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const score = ({ id, label, keywords = "", menu }: EditorCommand) => {
    const name = `${id} ${label}`.toLowerCase();
    const more = `${keywords} ${menu.join(" ")}`.toLowerCase();
    return words.reduce(
      (total, word) => total + (id.toLowerCase() === word ? 9 : name.includes(word) ? 3 : more.includes(word) ? 1 : 0),
      0,
    );
  };
  return commands
    .filter(({ id }) => isAllowed(id))
    .map((command) => ({ command, points: score(command) }))
    .filter(({ points }) => points > 0)
    .sort((a, b) => b.points - a.points)
    .slice(0, MAX_RESULTS)
    .map(({ command: { id, label, params, enabled, disabledReason } }) => ({
      id,
      label,
      params,
      ...(enabled ? {} : { unavailable: disabledReason ?? "not available now" }),
    }));
}

const SAMPLED_STROKES = new Set(["cloneStamp", "healingBrush"]);
const TAKES_PATH = /^layer\.new(Fill|Adjustment)Layer\./;

export const withoutChosenPath = (command: string, params: object) => (TAKES_PATH.test(command) ? { path: null, ...params } : params);

function namesDocument(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(([key, inner]) => /document/i.test(key) || namesDocument(inner));
}

export function whyRefused(command: string, params: Record<string, unknown>) {
  if (!isAllowed(command)) return `${command} is not available to you. The person can use the editor's own menus for this.`;
  if (namesDocument(params)) return "You can use only the document in front, so leave out params that name a document.";
  const brush = command === "path.stroke" ? String(params.tool) : command.replace(/^paint\./, "");
  const paintsPattern = brush === "healingBrush" && params.sourceMode === "pattern";
  if (SAMPLED_STROKES.has(brush) && !paintsPattern && !params.source && !params.offset) return `${command} needs \`source\` or \`offset\`.`;
  return undefined;
}
