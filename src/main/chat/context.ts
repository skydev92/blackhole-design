import { randomUUID } from "node:crypto";
import type { ContextRequest, MessageContext } from "@shared/chat";
import { type Area, DOCUMENT_CHANGED, type EditorDocument, type LayerRef, NOTHING_TO_SHOW, subjectOf } from "@shared/editor";
import type { EditorBridge } from "../editor/bridge";
import { saveFile } from "./store";

const THUMBNAIL_SIDE = 96;
const PICTURE_SIDE = 1024;
const MIN_SIDE = 16;

const rectangle = (area: Area | null) => {
  if (!area) return null;
  const [x, y, width, height] = area.map((value) => Math.round(value * 100) / 100);
  return { x, y, width, height };
};

function framing({ selectedArea }: EditorDocument): Area | undefined {
  if (!selectedArea) return undefined;
  const [x, y, width, height] = selectedArea;
  const [wide, tall] = [Math.max(width, MIN_SIDE), Math.max(height, MIN_SIDE)];
  return [x - (wide - width) / 2, y - (tall - height) / 2, wide, tall];
}

const picture = (bridge: EditorBridge, document: EditorDocument, maxSide: number) =>
  bridge.image({ area: framing(document), maxSide, maxScale: 2, expected: document }).catch((error: Error) => {
    if (error.message === NOTHING_TO_SHOW) return undefined;
    throw readable(error.message);
  });

export async function thumbnail(bridge: EditorBridge) {
  const { document } = bridge.state;
  return document && (await picture(bridge, document, THUMBNAIL_SIDE))?.png;
}

const readable = (message: string) => new Error(message === DOCUMENT_CHANGED ? "The design changed just then. Try again." : message);

const guidsOf = ({ selected }: EditorDocument) => selected.map(({ guid }) => guid);

const isAbout = (document: EditorDocument, { page, layers, guids }: MessageContext) =>
  page === document.page.id &&
  layers.length === document.selectedIds.length &&
  new Set([...layers, ...document.selectedIds]).size === layers.length &&
  guids.every((guid) => guidsOf(document).includes(guid));

export async function settle(bridge: EditorBridge, about: ContextRequest, signal?: AbortSignal) {
  const elsewhere = new Error(`This message is about ${about.documentName}, which is not the design in front.`);
  if (bridge.state.document?.key !== about.documentKey) throw elsewhere;
  const { document, error } = await bridge.finishEdit(about.documentKey);
  if (error === DOCUMENT_CHANGED || !document) throw elsewhere;
  if (error !== undefined) throw new Error(error);
  if ("position" in about) {
    if (JSON.stringify(document.position) !== JSON.stringify(about.position)) throw readable(DOCUMENT_CHANGED);
    return document;
  }
  if (isAbout(document, about)) return document;
  signal?.throwIfAborted();
  const [command, params] = about.layers.length ? ["select.set", { ids: about.layers }] : ["page.select", { id: about.page }];
  const reply = await bridge.change(document, command as string, params as object);
  if (reply.error === DOCUMENT_CHANGED || !reply.document) throw readable(DOCUMENT_CHANGED);
  if (reply.error !== undefined || !isAbout(reply.document, about))
    throw new Error("What this message is about is no longer in the design.");
  return reply.document;
}

const describe = ({ id, name, kind, bounds }: LayerRef) => ({ id, name, kind, bounds: rectangle(bounds) });

const ABOUT = {
  layers: "The request is about the selected layers unless the person says otherwise.",
  document: "The request is about the page in front.",
};

export async function captureContext(
  conversationId: string,
  bridge: EditorBridge,
  document: EditorDocument,
  signal: AbortSignal,
): Promise<MessageContext> {
  const { kind, label, detail } = subjectOf(document);
  const seen = await picture(bridge, document, PICTURE_SIDE);
  signal.throwIfAborted();
  const file = seen && `${randomUUID()}.png`;
  if (seen && file) await saveFile(conversationId, file, seen.png);
  const facts = {
    design: document.name,
    page: document.page,
    pages: document.pages,
    selectedLayers: document.selected.map(describe),
    ...(document.selectedIds.length > document.selected.length && { selectedLayerCount: document.selectedIds.length }),
    pictureCovers: seen && rectangle(seen.area),
  };
  const shown = seen ? "The first attached picture shows it as it looks now." : "The page is empty.";
  const summary = `<editor-state>\n${ABOUT[kind]} ${shown}\n${JSON.stringify(facts)}\n</editor-state>`;
  return {
    kind,
    label,
    detail,
    file,
    summary,
    documentKey: document.key,
    documentName: document.name,
    page: document.page.id,
    layers: document.selectedIds,
    guids: guidsOf(document),
  };
}
