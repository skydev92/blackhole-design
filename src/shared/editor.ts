export type Area = [x: number, y: number, width: number, height: number];

export type Edges = [left: number, top: number, right: number, bottom: number];

export type LayerRef = { id: number; name: string; kind: string; bounds: Area | null };

export type PaintTarget =
  | { kind: "composite" | "layerMask" | "vectorMask" | "filterMask" | "quickMask" }
  | { kind: "color" | "alpha"; index: number; colors?: number[] };

export type EditorDocument = {
  key: string;
  name: string;
  width: number;
  height: number;
  revision: number;
  target: PaintTarget;
  position: unknown;
  dirty: boolean;
  floating: [x: number, y: number] | null;
  historyState: string;
  historyStates: string[];
  activeLayer: LayerRef | null;
  selectedLayers: LayerRef[];
  selection: Area | null;
  selectionOnScreen: { area: Edges; canvas: Edges } | null;
};

export type Placement = { area?: Area | undefined; cover?: boolean; insideSelection?: boolean; layerName?: string | undefined };

export type EditorState = { document: EditorDocument | null; unsaved: string[] };

export type Subject = { kind: "selection" | "layers" | "document"; label: string; detail: string; area: Area | null };

const size = ([, , width, height]: Area) => `${width} × ${height}`;

export function subjectOf(document: EditorDocument): Subject {
  const { name, width, height, selection, selectedLayers } = document;
  if (selection) return { kind: "selection", label: "Selection", detail: size(selection), area: selection };
  const [layer] = selectedLayers;
  if (!layer) return { kind: "document", label: name, detail: `${width} × ${height}`, area: null };
  if (selectedLayers.length === 1)
    return { kind: "layers", label: layer.name, detail: layer.kind === "Pixel" ? "Layer" : layer.kind, area: layer.bounds };
  return { kind: "layers", label: `${selectedLayers.length} layers`, detail: "Selected", area: null };
}

export type EditorApi = {
  getState(): Promise<EditorState>;
  onState(listener: (state: EditorState) => void): () => void;
  thumbnail(): Promise<Uint8Array | undefined>;
  selectLayer(documentKey: string, layer: number): Promise<void>;
  goToHistoryState(documentKey: string, from: string, to: string): Promise<void>;
};

export type EditorImage = { area: Area; width: number; height: number; png: Uint8Array };

export type InspectedLayer = {
  id: number;
  name: string;
  kind: string;
  visible: boolean;
  opacity: number;
  blend: string;
  bounds: Area | null;
  children?: InspectedLayer[];
};

export type EditorInspection = {
  name: string;
  width: number;
  height: number;
  resolution: number;
  mode: string;
  activeLayer: number | null;
  selectedLayers: number[];
  selectionBounds: Area | null;
  history: string[];
  layers: InspectedLayer[];
};

export const DOCUMENT_CHANGED = "the document changed";

export type EditorReply<T = unknown> = { result?: T; error?: string; document?: EditorDocument | null };

export type EditorServe = (method: string, params: object, bytes: Uint8Array | undefined) => Promise<EditorReply>;

export type EditorCommand = {
  id: string;
  label: string;
  menu: string[];
  params: string;
  enabled: boolean;
  disabledReason: string | null;
  keywords?: string;
};
