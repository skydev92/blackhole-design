import { randomUUID } from "node:crypto";
import { documentInFront } from "@shared/editor";
import type { EditorBridge } from "../../editor/bridge";
import { editorTools } from "../editor-tools";
import type { Tool } from "../server";
import { runCommands } from "./commands";
import { designTools } from "./designs";
import { readPicture } from "./pictures";
import type { Grant, Needs, OutsideCall } from "./session";

export const INSTRUCTIONS = [
  "These tools read, change and see the design that is open in Blackhole Design, a design editor on this computer.",
  "Call app_status first. It opens the app when it is closed, and says which design is in front, what the person selected and which area they marked. Then read the design with editor_context, change it with editor_run and check it once with editor_look.",
  "design_open, design_save, design_export, design_history and design_close work with whole designs and files. app_show moves the person's view.",
  "The person can stop you in the app's own window, and may have chosen that the app asks them before you work. When a tool says that it waits for the person, tell them and stop.",
].join("\n");

const READING = ["app_status", "editor_context", "editor_look", "editor_find_commands"];
const DESTRUCTIVE = ["design_save", "design_export", "design_close"];
const OPENS_ANOTHER = ["new", "new_board", "templates", "new_from_template", "open"];

const PLACE = [
  "Put a picture into the design. `image` is the path of a PNG, JPEG, WebP or GIF file in the folder that this chat works in. Codex can also give the path of a picture that it created in this chat.",
  "With `layer`, the picture replaces the one in that layer and keeps its crop. A layer without a picture gets one that fills it.",
  "Without `layer`, it becomes a new layer that fills the `area` you give. app_status tells the area that the person marked. If you place a picture there again, it takes the place of the first one.",
].join("\n");

const statusTool = (bridge: EditorBridge, grant: Grant | undefined): Tool => ({
  name: "app_status",
  description:
    "Start here. Shows which designs are open and may be used, which one is in front, what the person selected and the area they marked, and the folder this chat works in. Opens Blackhole Design when it is closed.",
  inputSchema: { type: "object", properties: {} },
  run: async () => {
    if (!grant) throw new Error("No chat is connected.");
    const documents = await bridge.documents();
    const front = documentInFront(bridge.state);
    const usable = documents.filter((document) => grant.covers(document));
    const seen = front && grant.covers(front) ? front : undefined;
    const status = {
      folder: grant.folder ?? null,
      designs: usable.map(({ key, name, path, dirty }) => ({ id: key, name, path, unsaved: dirty, inFront: key === front?.key })),
      otherDesigns: documents.length - usable.length,
      ...(seen && { page: seen.page, selected: seen.selected, markedArea: bridge.state.area }),
      ...(front && !seen && { note: "A design that you may not use yet is in front. editor_context asks the person for it." }),
      ...(!front && { note: documents.length ? "The start page is in front." : "No design is open." }),
    };
    return [{ type: "text", text: JSON.stringify(status) }];
  },
});

const placeTool = (tool: Tool, call: OutsideCall | undefined, thread: unknown): Tool => ({
  ...tool,
  description: PLACE,
  run: async (input) => {
    if (!call) throw new Error("No chat is connected.");
    const { grant, turn } = call;
    const image = randomUUID();
    turn.addImage(image, () => readPicture(grant, String(input.image ?? ""), thread));
    return tool.run({ ...input, image }).finally(() => turn.dropImage(image));
  },
});

const isReading = (name: string) => READING.includes(name);

export function needsOf(name: string, { design, action }: Record<string, unknown>): Needs {
  const ofDesign = name.startsWith("design_");
  return {
    changes: !isReading(name),
    usesFront: !ofDesign || (design === undefined && !(name === "design_open" && OPENS_ANOTHER.includes(String(action)))),
    informs: name !== "editor_find_commands",
    endsJob: name === "design_close" || name === "design_history",
  };
}

export function outsideTools(bridge: EditorBridge, grant?: Grant, call?: OutsideCall, thread?: unknown): Tool[] {
  const editor = editorTools(bridge, call?.turn, { policy: runCommands(call?.files), signal: call?.signal, job: call?.files.id });
  const tools = editor.map((tool) => (tool.name === "editor_place_image" ? placeTool(tool, call, thread) : tool));
  return [statusTool(bridge, grant), ...tools, ...designTools(bridge, call)].map((tool) => ({
    ...tool,
    annotations: { readOnlyHint: isReading(tool.name), destructiveHint: DESTRUCTIVE.includes(tool.name), openWorldHint: false },
  }));
}
