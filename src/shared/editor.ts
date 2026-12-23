export type Area = [x: number, y: number, width: number, height: number];

export type Edges = [left: number, top: number, right: number, bottom: number];

export type LayerId = number | string;

export type LayerRef = { id: LayerId; name: string; kind: string; bounds: Area | null };

export type EditorDocument = {
  key: string;
  position: unknown;
  identity: string;
  pageIdentity: string;
  name: string;
  path: string | null;
  dirty: boolean;
  blank: boolean;
  revision: number;
  undoable: number[];
  page: { id: LayerId; name: string };
  pages: number;
  selected: LayerRef[];
  selectedIds: LayerId[];
  selectedArea: Area | null;
};

export type OpenDocument = Pick<EditorDocument, "key" | "name" | "path" | "dirty" | "blank" | "revision"> & {
  stamp: string;
  main: string | null;
  branch: string | null;
};

export type EditorState = {
  document: EditorDocument | null;
  unsaved: string[];
  closed: boolean;
  home: boolean;
  drawing: boolean;
  area: Area | null;
  focused?: LayerId | null;
};

export const documentInFront = ({ document, home }: EditorState) => (home ? null : document);

export type Subject = { kind: "area" | "layers" | "document"; label: string; detail: string };

const KINDS: Record<string, string> = {
  FRAME: "Frame",
  GROUP: "Group",
  SECTION: "Section",
  TEXT: "Text",
  COMPONENT: "Component",
  COMPONENT_SET: "Component set",
  INSTANCE: "Instance",
  BOOLEAN_OPERATION: "Shape",
  VECTOR: "Vector",
};

export function subjectOf({ name, page, selected, selectedIds }: EditorDocument, area: Area | null): Subject {
  if (area) return { kind: "area", label: "Area", detail: `${area[2]} × ${area[3]}` };
  const [layer] = selected;
  if (!layer) return { kind: "document", label: page.name, detail: name };
  if (selectedIds.length === 1) return { kind: "layers", label: layer.name, detail: KINDS[layer.kind] ?? "Layer" };
  return { kind: "layers", label: `${selectedIds.length} layers`, detail: "Selected" };
}

export type EditorApi = {
  getState(): Promise<EditorState>;
  onState(listener: (state: EditorState) => void): () => void;
  thumbnail(): Promise<Uint8Array | undefined>;
  setArea(change: { drawing?: boolean; area?: Area }): Promise<void>;
  showLayers(documentKey: string, layers: LayerId[]): Promise<void>;
  goToRevision(documentKey: string, from: number, to: number): Promise<void>;
  holdUnsaved(documentKey: string, held: boolean): Promise<void>;
};

export type EditorImage = { area: Area; width: number; height: number; png: Uint8Array };

export type ImageRequest = {
  document?: string;
  page?: LayerId | undefined;
  revision?: number;
  area?: Area | undefined;
  layer?: LayerId | undefined;
  layers?: LayerId[] | undefined;
  maxSide?: number;
  maxScale?: number;
};

export type ImagePlace = {
  name?: string | undefined;
  layer?: LayerId | undefined;
  area?: Area | undefined;
  covers?: Area | undefined;
  replaces?: { layer: LayerId; revision: number; base: number } | undefined;
};

export type PlacedImage = { layers: LayerId[]; within: LayerId[]; area: Area | null; hash: string };

export type NamedLayers = { count: number; layers: { id: LayerId; name: string }[] };

export type Comparison = {
  page: LayerId | null;
  area: Area | null;
  added: NamedLayers;
  changed: NamedLayers;
  removed: NamedLayers;
  shown: LayerId[];
};

export const DOCUMENT_CHANGED = "the document changed";
export const FOCUSED = "Leave Focus view to mark an area.";
export const STOPPED = "the reply was stopped";
export const NOTHING_TO_SHOW = "there is nothing to show";

export type EditorReply<T = unknown> = { result?: T; error?: string; document?: EditorDocument | null };

export type EditorServe = (method: string, params: object, bytes: Uint8Array | undefined) => Promise<EditorReply>;

export type EditorCommand = { id: string; label: string; params: string; menu: string | null; edits: boolean };
