import type { Area, Placement } from "@shared/editor";
import type { EditorBridge } from "../editor/bridge";
import { searchCommands, whyRefused, withoutChosenPath } from "./commands";
import type { EditTurn } from "./edit-turn";
import { layerList, rectangle } from "./inspect";
import type { Tool, ToolContent } from "./server";

const MAX_RESULT_CHARS = 12_000;
const MAX_SELECTED_IDS = 200;
const LOOK_SIDE = 1280;

const AREA_SCHEMA = {
  type: "object",
  description: "An area of the document in pixels, measured from its top left corner.",
  properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
  required: ["x", "y", "width", "height"],
};

const shorten = (text: string) => (text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}… (shortened)` : text);

const text = (value: unknown): ToolContent[] => {
  return [{ type: "text", text: shorten(typeof value === "string" ? value : JSON.stringify(value)) }];
};

function pageOf(layers: object[], from: number, room: number) {
  let length = 0;
  const page = layers.slice(from).filter((layer, index) => {
    length += JSON.stringify(layer).length + 1;
    return index === 0 || length <= room;
  });
  const next = from + page.length;
  return { ...(next < layers.length && { moreLayersFrom: next }), layers: page };
}

function readArea(value: unknown): Area | undefined {
  if (value === undefined || value === null) return undefined;
  const { x, y, width, height } = value as Record<string, unknown>;
  const numbers = [x, y, width, height].map(Number);
  if (numbers.some((number) => !Number.isFinite(number))) throw new Error("`area` needs the numbers x, y, width and height.");
  return numbers.map(Math.round) as Area;
}

function readSteps(commands: unknown) {
  if (!Array.isArray(commands) || !commands.length) throw new Error("`commands` needs at least one command.");
  return commands.map((step: { command?: unknown; params?: unknown } | null) => {
    if (typeof step?.command !== "string") throw new Error("Each item in `commands` needs a `command` id.");
    const { command, params = {} } = step;
    if (typeof params !== "object" || params === null) throw new Error(`The params of ${command} need to be an object.`);
    const refusal = whyRefused(command, params as Record<string, unknown>);
    if (refusal) throw new Error(refusal);
    return { command, params: withoutChosenPath(command, params) };
  });
}

export function editorTools(bridge: EditorBridge, current: EditTurn | undefined): Tool[] {
  const turn = () => {
    if (!current) throw new Error("No reply is in progress.");
    return current;
  };

  return [
    {
      name: "editor_context",
      description:
        "Read the open document: its size, layers from top to bottom, selected layers, selected area and recent history. Call this before a change. A long layer list comes in parts: ask again with `layersFrom` set to `moreLayersFrom`.",
      inputSchema: { type: "object", properties: { layersFrom: { type: "integer", minimum: 0 } } },
      run: async ({ layersFrom }) => {
        const seen = await turn().context();
        if (!seen) return text("No document is open. Create one with the command file.new, or ask the person to open a photo.");
        const facts = {
          name: seen.name,
          revision: seen.document?.revision,
          paintsOn: seen.document?.target,
          width: seen.width,
          height: seen.height,
          resolution: seen.resolution,
          mode: seen.mode,
          activeLayer: seen.activeLayer,
          selectedLayers: seen.selectedLayers.slice(0, MAX_SELECTED_IDS),
          selectedLayerCount: seen.selectedLayers.length,
          selection: rectangle(seen.selectionBounds),
          recentHistory: seen.history.slice(-5),
        };
        const room = MAX_RESULT_CHARS - JSON.stringify(facts).length - 100;
        return text({ ...facts, ...pageOf(layerList(seen.layers), Math.max(0, Math.trunc(Number(layersFrom)) || 0), room) });
      },
    },
    {
      name: "editor_look",
      description:
        "See the document as a picture. Give an area to look closer, or a layer id to see that layer alone. The reply states which area the picture covers and its scale.",
      inputSchema: { type: "object", properties: { area: AREA_SCHEMA, layer: { type: "integer" } } },
      run: ({ area, layer }) =>
        turn().look(async (expected) => {
          const picture = await bridge.image({
            area: readArea(area),
            layer: layer === undefined ? undefined : Number(layer),
            maxSide: LOOK_SIDE,
            expected,
          });
          const [x, y, width, height] = picture.area;
          return [
            { type: "image", data: Buffer.from(picture.png).toString("base64"), mimeType: "image/png" },
            ...text({ area: { x, y, width, height }, documentPixelsPerPicturePixel: Number((width / picture.width).toFixed(3)) }),
          ];
        }),
    },
    {
      name: "editor_find_commands",
      description:
        "Find editor commands by words, such as 'hue saturation' or 'text layer'. Each result has the exact id and the parameters that editor_run needs.",
      inputSchema: { type: "object", properties: { search: { type: "string" } }, required: ["search"] },
      run: ({ search }) =>
        turn().look(async (expected) => {
          const found = searchCommands(await bridge.commands(expected), String(search ?? ""));
          return text(found.length ? found : "No command matches. Try other words.");
        }),
    },
    {
      name: "editor_run",
      description:
        "Run one or more editor commands in order. It stops at the first command that fails. Find ids and parameters with editor_find_commands first. Commands act on the active layer. Painting, fills and filters stay inside the selected area. Layer properties, fill layer colours and canvas changes affect everything, so for those use a new fill or adjustment layer, which takes the selected area as its mask.",
      inputSchema: {
        type: "object",
        properties: {
          commands: {
            type: "array",
            minItems: 1,
            items: { type: "object", properties: { command: { type: "string" }, params: { type: "object" } }, required: ["command"] },
          },
        },
        required: ["commands"],
      },
      run: async ({ commands }) => {
        const steps = readSteps(commands);
        return turn().change(async (apply) => {
          const results: object[] = [];
          for (const { command, params } of steps) {
            try {
              results.push({ command, result: await apply("run", { command, params }) });
            } catch (error) {
              throw new Error(shorten(JSON.stringify({ failed: { command, error: (error as Error).message }, done: results })));
            }
          }
          return text(results);
        });
      },
    },
    {
      name: "editor_place_image",
      description:
        "Put an image into the document as a new layer. If no document is open, the image opens as a new document. `image` is the name of an attached image, or `created-1` for the first image you created in this reply, `created-2` for the second. The image goes into the area you give, or else into the selected area, or else fits the whole document. If an area is selected, a mask shows the image only inside the selection. Set inside_selection to false only when the person asks for something outside it.",
      inputSchema: {
        type: "object",
        properties: {
          image: { type: "string" },
          area: AREA_SCHEMA,
          inside_selection: { type: "boolean" },
          layer_name: { type: "string" },
        },
        required: ["image"],
      },
      run: async ({ image, area, inside_selection, layer_name }) => {
        const current = turn();
        return current.change(async (apply, document) => {
          const { name, bytes } = await current.image(String(image));
          if (!document) {
            await apply("open", { name }, bytes);
            return text("No document was open, so the image is now a new document.");
          }
          const selection = inside_selection === false ? null : document.selection;
          const placement: Placement = {
            area: readArea(area) ?? selection ?? undefined,
            cover: Boolean(selection),
            insideSelection: Boolean(selection),
            layerName: layer_name ? String(layer_name) : undefined,
          };
          return text(await apply("place", { name, ...placement }, bytes));
        });
      },
    },
  ];
}

export const codexOffer = (turn: EditTurn | undefined): Tool => ({
  name: "offer_codex",
  description:
    "You cannot create or repaint pixels, but Codex can. When a request needs a new image, new content in a photo, or a repainted area, call this with the full request in the person's words. The person then gets a button that sends it to Codex. Do not call it for changes that editor commands can make.",
  inputSchema: { type: "object", properties: { request: { type: "string" } }, required: ["request"] },
  run: async ({ request }) => {
    if (turn) turn.codexRequest = String(request);
    return [{ type: "text", text: "The button is shown. Tell the person in one sentence that Codex can create this." }];
  },
});
