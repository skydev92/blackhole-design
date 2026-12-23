import type { Area, EditorDocument, ImagePlace, LayerId } from "@shared/editor";
import type { EditorBridge } from "../editor/bridge";
import { CHAT_COMMANDS, type CommandPolicy, searchCommands, whyRefused } from "./commands";
import { checkCall, type EditTurn, layerKey } from "./edit-turn";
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

export const text = (value: unknown): ToolContent[] => [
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

function readSteps(commands: unknown, policy: CommandPolicy) {
  if (!Array.isArray(commands) || !commands.length) throw new Error("`commands` needs at least one command.");
  const steps = commands.map((step: { command?: unknown; params?: unknown; as?: unknown } | null) => {
    if (typeof step?.command !== "string") throw new Error("Each item in `commands` needs a `command` id.");
    const { command, params = {}, as } = step;
    const unknown = Object.keys(step).find((field) => !STEP_FIELDS.includes(field));
    if (unknown) throw new Error(`${command} has an unknown field ${JSON.stringify(unknown)}. Use ${STEP_FIELDS.join(", ")}.`);
    if (typeof params !== "object" || params === null || Array.isArray(params))
      throw new Error(`The params of ${command} need to be an object.`);
    if ("$ref" in params || "$step" in params) throw new Error(`Use {"$ref": "name"} inside the params of ${command}, in place of an id.`);
    const refusal = whyRefused(command, params, policy);
    if (refusal) throw new Error(refusal);
    return { command, params, ...(as !== undefined && { as: String(as) }) };
  });
  return policy.prepare?.(steps) ?? steps;
}

export type CallOptions = { policy: CommandPolicy; signal?: AbortSignal | undefined; job?: string | undefined };

export function editorTools(
  bridge: EditorBridge,
  current: EditTurn | undefined,
  { policy, signal, job }: CallOptions = { policy: CHAT_COMMANDS },
): Tool[] {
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
        const { result, document, unexpected } = await turn().context(params, layer === undefined, signal);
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
        "See the design as a picture. Give a layer to see that layer, or an area to look closer. Without either you see the whole page. Look once after your changes to check them. Set `original` to true with a layer to see the whole picture that an image layer holds, without its crop.",
      inputSchema: { type: "object", properties: { area: AREA_SCHEMA, layer: LAYER_ID, original: { type: "boolean" } } },
      run: ({ area, layer, original }) =>
        turn().look(async (expected) => {
          if (layer !== undefined && area !== undefined) throw new Error("Give a `layer` or an `area`, not both.");
          if (original && layer !== undefined) {
            const { data, width, height } = await bridge.original(expected, layer as LayerId);
            const png = await bridge.decode(Buffer.from(data, "base64"), true);
            return [
              { type: "image", data: Buffer.from(png).toString("base64"), mimeType: "image/png" },
              ...text({ original: { width, height } }),
            ];
          }
          const picture = await bridge.image({
            area: readArea(area),
            layer: layer === undefined ? undefined : (layer as string | number),
            maxSide: LOOK_SIDE,
            maxScale: 2,
            expected,
          });
          if (expected) turn().looked(expected, picture.area, layer as LayerId | undefined);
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
          const found = searchCommands(await bridge.commands(expected), String(search ?? ""), policy);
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
        const change = async (expected: EditorDocument) => {
          const batch = { label: "Edit from the chat", commands: readSteps(commands, policy) };
          return bridge.change(expected, "command.batch", batch, reply.turnId, job);
        };
        return text(await reply.change(refreshes, change, signal));
      },
    },
    {
      name: "editor_place_image",
      description: [
        "Put a picture into the design. `image` is the name of an attached image, `created-1` for the first picture you created in this reply, `created-2` for the second, or `project:/` and the path of a project picture that you read with project_read.",
        "With `layer`, the picture replaces the one in that layer and keeps its crop. A layer without a picture gets one that fills it.",
        "Without `layer`, it becomes a new layer. If the person marked an area, the new layer fills exactly that area. Otherwise it fills the `area` you give. If you place a picture there again, it takes the place of the first one.",
        "If the picture shows more than the marked area, give `area` the place that the whole picture covers. The app then shows only the part inside the marked area.",
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: { image: { type: "string" }, layer: LAYER_ID, area: AREA_SCHEMA, name: { type: "string" } },
        required: ["image"],
      },
      run: async ({ image, layer: given, area, name }) => {
        const reply = turn();
        const layer = given ?? undefined;
        const place = async (expected: EditorDocument) => {
          const covers = readArea(area);
          const marked = reply.areaIn(expected);
          const into = (): [string, ImagePlace] => {
            if (layer !== undefined && covers) throw new Error("Give a `layer` or an `area`, not both.");
            if (layer !== undefined && marked && !reply.isPlaced(layer as LayerId))
              throw new Error(
                "The person marked an area. Leave out `layer`, so that the picture covers the area and other layers stay as they are.",
              );
            if (layer !== undefined) return [layerKey(layer as LayerId), { layer: layer as LayerId }];
            const target = marked ?? covers;
            if (!target) throw new Error("Give a `layer` or an `area`. Without one, the person can add the picture from the chat.");
            return [`area ${expected.page.id} ${target}`, { area: target, covers, name: name ? String(name) : undefined }];
          };
          const [spot, place] = into();
          const replaces = reply.checkPlacement(spot);
          const bytes = await reply.image(String(image));
          checkCall(signal);
          const placed = await bridge.placeImage(expected, bytes, { ...place, replaces }, reply.turnId);
          if (placed.error === undefined && placed.result && placed.document)
            reply.placed(String(image), expected.revision, placed.document, spot, placed.result);
          return placed;
        };
        return text(await reply.change(refreshes, place, signal));
      },
    },
  ];
}

export const codexOffer = (turn: EditTurn | undefined): Tool => ({
  name: "offer_codex",
  description:
    "You cannot create or repaint pictures, but Codex can. When a request needs a new photo or illustration, new content in a photo, or a repainted area, call this with the full request in the person's words. The person then gets a button that sends it to Codex. Do not call it for shapes, text and other things that editor commands can make.",
  inputSchema: { type: "object", properties: { request: { type: "string" } }, required: ["request"] },
  run: async ({ request }) => {
    if (turn) turn.codexRequest = String(request);
    return [{ type: "text", text: "The button is shown. Tell the person in one sentence that Codex can create this." }];
  },
});
