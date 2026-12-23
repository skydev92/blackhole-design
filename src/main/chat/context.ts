import { randomUUID } from "node:crypto";
import type { ContextRequest, MessageContext } from "@shared/chat";
import { type Area, DOCUMENT_CHANGED, type EditorDocument, type PaintTarget, subjectOf } from "@shared/editor";
import type { EditorBridge } from "../editor/bridge";
import { frameAround } from "../editor/frame";
import { saveFile } from "./store";

const THUMBNAIL_SIDE = 96;
const PICTURE_SIDE = 1024;

const rectangle = (area: Area | null) => area && { x: area[0], y: area[1], width: area[2], height: area[3] };

function onCanvas([x, y, width, height]: Area, document: EditorDocument): Area | undefined {
  const [left, top] = [Math.max(0, x), Math.max(0, y)];
  const [right, bottom] = [Math.min(document.width, x + width), Math.min(document.height, y + height)];
  return right > left && bottom > top ? [left, top, right - left, bottom - top] : undefined;
}

function framing(document: EditorDocument): { area?: Area | undefined; layer?: number | undefined } {
  const { kind, area } = subjectOf(document);
  const visible = area ? onCanvas(area, document) : undefined;
  if (area && !visible) throw new Error(`The selected ${kind === "selection" ? "area" : "layer"} is outside the canvas.`);
  const [layer, ...others] = document.selectedLayers;
  const alone = kind === "layers" && layer && !others.length && !["Adjustment", "Filter"].includes(layer.kind);
  return alone ? { layer: layer.id, area: visible } : { area: visible };
}

export async function thumbnail(bridge: EditorBridge) {
  const { document } = bridge.state;
  if (!document) return undefined;
  return (await bridge.image({ ...framing(document), maxSide: THUMBNAIL_SIDE })).png;
}

const activeLast = ({ selectedLayers, activeLayer }: EditorDocument) => {
  const ids = selectedLayers.map(({ id }) => id);
  return activeLayer && ids.includes(activeLayer.id) ? [...ids.filter((id) => id !== activeLayer.id), activeLayer.id] : ids;
};

const sameTarget = (one: PaintTarget, other: PaintTarget) => JSON.stringify(one) === JSON.stringify(other);

const UNRESTORABLE = {
  filterMask: "Select the filter mask again, then send this again.",
  quickMask: "Turn on Quick Mask in the editor again, then send this again.",
};

function channelOf(target: PaintTarget) {
  if ("index" in target) return target.colors ? { colors: target.colors } : { [target.kind]: target.index };
  if (target.kind === "filterMask" || target.kind === "quickMask") throw new Error(UNRESTORABLE[target.kind]);
  return target.kind === "layerMask" ? "mask" : target.kind;
}

const readable = (message: string) => new Error(message === DOCUMENT_CHANGED ? "The document changed just then. Try again." : message);

export async function settle(bridge: EditorBridge, about: ContextRequest, signal?: AbortSignal) {
  const { document: inFront } = await bridge.inspect();
  if (inFront?.key !== about.documentKey)
    throw new Error(`This message is about ${about.documentName}, which is not the document in front.`);
  if ("position" in about && JSON.stringify(inFront.position) !== JSON.stringify(about.position)) throw readable(DOCUMENT_CHANGED);
  let document: EditorDocument = inFront;
  const step = async (method: "run" | "restoreSelection", params: object) => {
    signal?.throwIfAborted();
    const reply = await bridge.change(document, method, params);
    if (reply.error !== undefined) throw readable(reply.error);
    if (!reply.document) throw readable(DOCUMENT_CHANGED);
    document = reply.document;
  };
  if (document.floating) await step("run", { command: "select.drop" });
  if (!("layers" in about)) return document;
  if (document.target.kind === "quickMask" && about.target?.kind !== "quickMask")
    throw new Error("Leave Quick Mask in the editor, then send this again.");
  if (about.layers.join() !== activeLast(document).join())
    await step(
      "run",
      about.layers.length ? { command: "layer.select", params: { layers: about.layers } } : { command: "select.deselectLayers" },
    );
  if (about.target && !sameTarget(about.target, document.target)) {
    await step("run", { command: "channel.target", params: { channel: channelOf(about.target) } });
  }
  if (about.selection !== undefined) await step("restoreSelection", { id: about.selection });
  else if (document.selection) await step("run", { command: "select.deselect" });
  return document;
}

export async function captureContext(
  conversationId: string,
  bridge: EditorBridge,
  document: EditorDocument,
  signal: AbortSignal,
): Promise<MessageContext> {
  const { kind, label, detail } = subjectOf(document);
  const { area, layer } = framing(document);
  const frame = kind === "selection" && area ? { area: frameAround(area, document) } : { area, layer };
  const read = async () => ({
    picture: await bridge.image({ ...frame, maxSide: PICTURE_SIDE, fadeOutside: kind === "selection", expected: document }),
    selection: document.selection ? await bridge.keepSelection(document) : undefined,
  });
  const { picture, selection } = await read().catch(({ message }: Error) => {
    throw readable(message);
  });
  signal.throwIfAborted();
  const file = `${randomUUID()}.png`;
  await saveFile(conversationId, file, picture.png);
  const facts = {
    document: { name: document.name, width: document.width, height: document.height },
    selectedArea: rectangle(document.selection),
    selectedLayers: document.selectedLayers.map(({ id, name, bounds }) => ({ id, name, bounds: rectangle(bounds) })),
    paintsOn: document.target,
    pictureCovers: rectangle(picture.area),
  };
  const about = {
    selection:
      "The person selected an area. The request is about that area. The picture also shows a margin around it, and fades everything outside the selected shape towards white. The document itself is not faded. Keep everything outside the shape exactly as it is.",
    layers: "The request is about the selected layers unless the person says otherwise.",
    document: "The request is about the open document.",
  }[kind];
  const shown = frame.layer === undefined ? "as it looks now" : "on its own, without the other layers";
  const summary = `<editor-state>\n${about} The first attached picture shows it ${shown}.\n${JSON.stringify(facts)}\n</editor-state>`;
  return {
    kind,
    label,
    detail,
    file,
    summary,
    documentKey: document.key,
    documentName: document.name,
    selection,
    layers: activeLast(document),
    target: document.target,
  };
}
