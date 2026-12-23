import { randomUUID } from "node:crypto";
import type { ContextRequest, MessageContext } from "@shared/chat";
import {
  type Area,
  DOCUMENT_CHANGED,
  documentInFront,
  type EditorDocument,
  type EditorImage,
  FOCUSED,
  type ImageRequest,
  type LayerRef,
  NOTHING_TO_SHOW,
  subjectOf,
} from "@shared/editor";
import type { EditorBridge } from "../editor/bridge";
import { saveFile } from "./store";

const THUMBNAIL_SIDE = 96;
const PICTURE_SIDE = 1024;
const MIN_SIDE = 16;
const AREA_MARGIN = 0.25;

type Framing = Pick<ImageRequest, "area" | "layers">;

const rectangle = (area: Area | null) => {
  if (!area) return null;
  const [x, y, width, height] = area.map((value) => Math.round(value * 100) / 100);
  return { x, y, width, height };
};

function framing({ selectedArea, selectedIds }: EditorDocument): Framing {
  if (!selectedArea) return {};
  const [x, y, width, height] = selectedArea;
  const [wide, tall] = [Math.max(width, MIN_SIDE), Math.max(height, MIN_SIDE)];
  return { area: [x - (wide - width) / 2, y - (tall - height) / 2, wide, tall], layers: selectedIds };
}

function around([x, y, width, height]: Area): Area {
  const margin = Math.max(width, height) * AREA_MARGIN;
  return [x - margin, y - margin, width + 2 * margin, height + 2 * margin];
}

const picture = (bridge: EditorBridge, document: EditorDocument, maxSide: number, part: Framing) =>
  bridge.image({ ...part, maxSide, maxScale: 2, expected: document }).catch((error: Error) => {
    if (error.message === NOTHING_TO_SHOW) return undefined;
    throw readable(error.message);
  });

export async function thumbnail(bridge: EditorBridge) {
  const document = documentInFront(bridge.state);
  return (
    document && (await picture(bridge, document, THUMBNAIL_SIDE, bridge.state.area ? { area: bridge.state.area } : framing(document)))?.png
  );
}

const readable = (message: string) => new Error(message === DOCUMENT_CHANGED ? "The design changed just then. Try again." : message);

export async function settle(bridge: EditorBridge, about: ContextRequest, signal?: AbortSignal) {
  const elsewhere = new Error(`This message is about ${about.documentName}, which is not the design in front.`);
  if (documentInFront(bridge.state)?.key !== about.documentKey) throw elsewhere;
  signal?.throwIfAborted();
  const { document, error } = await bridge.finishEdit(about.documentKey, "position" in about ? about.position : undefined);
  if (error === DOCUMENT_CHANGED && document?.key === about.documentKey) throw readable(DOCUMENT_CHANGED);
  if (error === DOCUMENT_CHANGED || !document) throw elsewhere;
  if (error !== undefined) throw new Error(error);
  if ("position" in about) {
    const same = JSON.stringify([document.position, bridge.state.area]) === JSON.stringify([about.position, about.area]);
    if (!same) throw readable(DOCUMENT_CHANGED);
    return document;
  }
  signal?.throwIfAborted();
  const shown = await bridge.show(about);
  if (shown.error === DOCUMENT_CHANGED || !shown.document) throw readable(DOCUMENT_CHANGED);
  if (shown.error !== undefined)
    throw new Error(shown.error === FOCUSED ? FOCUSED : "What this message is about is no longer in the design.");
  if (bridge.state.drawing || JSON.stringify(about.area) !== JSON.stringify(bridge.state.area)) {
    const { area, documentKey, page } = about;
    await bridge.setArea({ area, document: documentKey, page }).catch((error: Error) => {
      throw readable(error.message);
    });
  }
  return shown.document;
}

const describe = ({ id, name, kind, bounds }: LayerRef) => ({ id, name, kind, bounds: rectangle(bounds) });

const ABOUT = {
  area: "The request is about the marked area unless the person says otherwise. Leave everything outside it as it is.",
  layers: "The request is about the selected layers unless the person says otherwise.",
  document: "The request is about the page in front.",
};

export async function captureContext(
  conversationId: string,
  bridge: EditorBridge,
  document: EditorDocument,
  area: Area | null,
  signal: AbortSignal,
): Promise<MessageContext> {
  const { kind, label, detail } = subjectOf(document, area);
  const keep = async (shown: EditorImage | undefined) => {
    signal.throwIfAborted();
    const file = shown && `${randomUUID()}.png`;
    if (shown && file) await saveFile(conversationId, file, shown.png);
    return file;
  };
  const seen = await picture(bridge, document, PICTURE_SIDE, area ? { area } : framing(document));
  const wider = area && (await picture(bridge, document, PICTURE_SIDE, { area: around(area) }));
  const inArea =
    area &&
    (await bridge.layersIn(document, area).catch((error: Error) => {
      throw readable(error.message);
    }));
  const file = await keep(seen);
  const surroundings = wider ? await keep(wider) : undefined;
  const facts = {
    design: document.name,
    page: document.page,
    pages: document.pages,
    ...(area && inArea && { area: rectangle(area), layersInArea: inArea.layers.map(describe), layersInAreaCount: inArea.count }),
    ...(inArea &&
      inArea.count > inArea.layers.length && { note: "Only the top layers in the area are listed. editor_context gives the rest." }),
    ...(!area && { selectedLayers: document.selected.map(describe) }),
    ...(!area && document.selectedIds.length > document.selected.length && { selectedLayerCount: document.selectedIds.length }),
    pictureCovers: seen && rectangle(seen.area),
    ...(wider && { secondPictureCovers: rectangle(wider.area) }),
  };
  const second = wider ? " The second picture shows the same place with its surroundings." : "";
  const shown = seen ? `The first attached picture shows it as it looks now.${second}` : "The page is empty.";
  const summary = `<editor-state>\n${ABOUT[kind]} ${shown}\n${JSON.stringify(facts)}\n</editor-state>`;
  return {
    kind,
    label,
    detail,
    file,
    surroundings,
    summary,
    documentKey: document.key,
    documentName: document.name,
    page: document.page.id,
    layers: area ? [] : document.selectedIds,
    identity: area ? document.pageIdentity : document.identity,
    area,
  };
}
