import type { Area, EditorDocument } from "@shared/editor";
import type { EditorBridge } from "../editor/bridge";
import { searchCommands, whyRefused } from "./commands";
import type { EditTurn } from "./edit-turn";
import type { Tool, ToolContent } from "./server";

const MAX_RESULT_CHARS = 16_000;
const LOOK_SIDE = 1280;
const DETAIL_DEPTH = 4;
const OUTLINE_DEPTH = 12;

const LAYER_ID = { type: ["integer", "string"] };
const AREA_SCHEMA = {
  type: "object",
  description: "An area of the page in page units.",
  properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
  required: ["x", "y", "width", "height"],
};

const shorten = (text: string) =>
  text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}… (shortened, ask for one layer to see more)` : text;

const text = (value: unknown): ToolContent[] => [
  { type: "text", text: shorten(typeof value === "string" ? value : JSON.stringify(value)) },
];

function readArea(value: unknown): Area | undefined {
  if (value === undefined || value === null) return undefined;
  const { x, y, width, height } = value as Record<string, unknown>;
  const numbers = [x, y, width, height].map(Number);
  if (numbers.some((number) => !Number.isFinite(number))) throw new Error("`area` needs the numbers x, y, width and height.");
  return numbers as Area;
}

const STEP_FIELDS = ["command", "params", "as"];

function readSteps(commands: unknown) {
  if (!Array.isArray(commands) || !commands.length) throw new Error("`commands` needs at least one command.");
  return commands.map((step: { command?: unknown; params?: unknown; as?: unknown } | null) => {
    if (typeof step?.command !== "string") throw new Error("Each item in `commands` needs a `command` id.");
    const { command, params = {}, as } = step;
    const unknown = Object.keys(step).find((field) => !STEP_FIELDS.includes(field));
    if (unknown) throw new Error(`${command} has an unknown field ${JSON.stringify(unknown)}. Use ${STEP_FIELDS.join(", ")}.`);
    if (typeof params !== "object" || params === null || Array.isArray(params))
      throw new Error(`The params of ${command} need to be an object.`);
    if ("$ref" in params || "$step" in params) throw new Error(`Use {"$ref": "name"} inside the params of ${command}, in place of an id.`);
    const refusal = whyRefused(command, params);
    if (refusal) throw new Error(refusal);
    return { command, params, ...(as !== undefined && { as: String(as) }) };
  });
}

export function editorTools(bridge: EditorBridge, current: EditTurn | undefined): Tool[] {
  const refreshes = current?.refreshes ?? 0;
  const turn = () => {
    if (!current) throw new Error("No reply is in progress.");
    return current;
  };

  return [
    {
      name: "editor_context",
      description:
        "Read the open design. Without `layer` you get the pages, the selection and an outline of every layer on the page. With `layer` you get all properties of that layer and the layers inside it. Coordinates are page units, x to the right and y down. `x` and `y` are relative to the parent frame, `absoluteBounds` is relative to the page.",
      inputSchema: { type: "object", properties: { layer: LAYER_ID } },
      run: async ({ layer }) => {
        const params = layer === undefined ? { outline: true, depth: OUTLINE_DEPTH } : { id: layer, depth: DETAIL_DEPTH };
        const { result, document, unexpected } = await turn().context(params, layer === undefined);
        if (!document) return text("No design is open. Ask the person to open or create one.");
        const { name, page, revision, selected } = document;
        if (layer !== undefined) return text({ page, revision, selected, layer: result });
        const note = unexpected ? { note: "The person changed the design or the selection since you last read it." } : {};
        return text({ ...note, name, page, revision, selected, design: result });
      },
    },
    {
      name: "editor_look",
      description:
        "See the design as a picture. Give a layer to see that layer, or an area to look closer. Without either you see the whole page. Look once after your changes to check them.",
      inputSchema: { type: "object", properties: { area: AREA_SCHEMA, layer: LAYER_ID } },
      run: ({ area, layer }) =>
        turn().look(async (expected) => {
          const picture = await bridge.image({
            area: readArea(area),
            layer: layer === undefined ? undefined : (layer as string | number),
            maxSide: LOOK_SIDE,
            maxScale: 2,
            expected,
          });
          const [x, y, width, height] = picture.area;
          return [
            { type: "image", data: Buffer.from(picture.png).toString("base64"), mimeType: "image/png" },
            ...text({ area: { x, y, width, height }, pageUnitsPerPixel: Number((width / picture.width).toFixed(3)) }),
          ];
        }),
    },
    {
      name: "editor_find_commands",
      description:
        "Find editor commands by words, such as 'auto layout' or 'text style'. Each result has the exact id and the parameters that editor_run needs. You already know the common ones from the description of editor_run.",
      inputSchema: { type: "object", properties: { search: { type: "string" } }, required: ["search"] },
      run: ({ search }) =>
        turn().look(async (expected) => {
          const found = searchCommands(await bridge.commands(expected), String(search ?? ""));
          return text(found.length ? found : "No command matches. Try other words.");
        }),
    },
    {
      name: "editor_run",
      description: [
        "Change the design. All commands run in order as one step. If one fails, none of them is applied and the error names it.",
        'Give a command a name with `as`, and use its result in a later command with {"$ref": "name"} in place of an id.',
        "Common commands:",
        "node.create {type: frame|rectangle|ellipse|line|vector|text|section, parent?, x?, y?, width?, height?, name?, text? (for text), path? (SVG path data, for vector), props?: {the properties of node.set}, children?: [the same again]}. Build a whole screen or card with one call and nested children.",
        'node.set {ids, and any of: name, x, y, width, height, visible, opacity, fill: "#RRGGBB"|"none", fills, stroke, strokeWeight, cornerRadius, effects, characters, fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, textAlign, textAutoResize, layout: horizontal|vertical|null, gap, padding: number|[top, right, bottom, left], mainAlign: min|center|max|spaceBetween, crossAlign: min|center|max, sizingH and sizingV: fixed|hug|fill, clip}',
        "edit.delete {ids}, edit.duplicate {ids, dx?, dy?}, node.reparent {ids, parent, index?}, object.rename {ids, name}, select.set {ids}",
        "component.create {ids}, instance.create {component, parent?, x?, y?}, page.add {name}",
        "Always name the layers with `ids`. Auto layout places the layers inside its frame, so set gap, padding and sizing there and not x and y.",
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: {
          commands: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              properties: { command: { type: "string" }, params: { type: "object" }, as: { type: "string" } },
              required: ["command"],
            },
          },
        },
        required: ["commands"],
      },
      run: async ({ commands }) => {
        const reply = turn();
        const change = async (expected: EditorDocument) =>
          bridge.change(expected, "command.batch", { label: "Edit from the chat", commands: readSteps(commands) }, reply.turnId);
        return text(await reply.change(refreshes, change));
      },
    },
  ];
}
