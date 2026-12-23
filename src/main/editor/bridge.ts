import { EventEmitter } from "node:events";
import type { MessageContext } from "@shared/chat";
import type {
  Area,
  Comparison,
  EditorCommand,
  EditorDocument,
  EditorImage,
  EditorReply,
  EditorState,
  ImagePlace,
  ImageRequest,
  LayerId,
  LayerRef,
  OpenDocument,
  PlacedImage,
} from "@shared/editor";
import { type IpcMainEvent, ipcMain, type WebContents } from "electron";

const NO_DOCUMENT: EditorState = { document: null, unsaved: [], closed: false, home: false, drawing: false, area: null };

const at = (expected: EditorDocument | null | undefined) => (expected === undefined ? {} : { expected: expected?.position ?? null });

type Pending = { resolve: (reply: EditorReply) => void; reject: (error: Error) => void };

export type StepGuard = { about?: string | null; expected?: unknown; reviewed?: { document: string; stamp: string } };

export class EditorBridge extends EventEmitter<{ state: [EditorState] }> {
  private contents: WebContents | undefined;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  state: EditorState = NO_DOCUMENT;

  constructor() {
    super();
    ipcMain.on("editor:reply", (event, id: number, reply: EditorReply | null) => {
      if (event.sender !== this.contents) return;
      const waiting = this.pending.get(id);
      if (!waiting) return;
      this.pending.delete(id);
      waiting.resolve(reply ?? { error: "The editor sent an unreadable reply." });
    });
    const follow = (event: IpcMainEvent, change: Partial<EditorState>) => {
      if (event.sender === this.contents) this.setState({ ...this.state, ...change });
    };
    ipcMain.on("editor:state", follow);
    ipcMain.on("editor:area", follow);
  }

  get running() {
    return this.contents !== undefined;
  }

  attach(contents: WebContents) {
    this.contents = contents;
  }

  detach(reason: string) {
    this.contents = undefined;
    for (const { reject } of this.pending.values()) reject(new Error(reason));
    this.pending.clear();
    this.setState(NO_DOCUMENT);
  }

  run<T = unknown>(command: string, params: object = {}, bytes?: Uint8Array) {
    return this.call<T>("run", { command, params }, bytes);
  }

  change<T>(expected: EditorDocument | null, command: string, params: object, turn?: string, job?: string) {
    return this.send("run", { command, params, turn, job, expected: expected?.position ?? null }) as Promise<EditorReply<T>>;
  }

  step<T>(command: string, params: object, turn: string, job: string, guard: StepGuard = {}) {
    return this.send("run", { command, params, turn, job, ...guard }) as Promise<EditorReply<T>>;
  }

  bringToFront(document: string, turn: string) {
    return this.send("front", { document, turn });
  }

  closeDesign(document: string, turn: string, stamp?: string) {
    return this.send("closeDesign", { document, turn, stamp });
  }

  undoTo(document: string, from: number, to: number, turn: string) {
    return this.send("goTo", { document, from, to, turn });
  }

  finishEdit(document: string, expected?: unknown) {
    return this.send("finishEdit", { document, ...(expected !== undefined && { expected }) });
  }

  show({ documentKey, page, layers, identity, area }: Pick<MessageContext, "documentKey" | "page" | "layers" | "identity" | "area">) {
    return this.send("show", { document: documentKey, page, layers, identity, area });
  }

  closeLayers() {
    return this.call<null>("closeLayers", {});
  }

  goTo(document: string, from: number, to: number) {
    return this.call<null>("goTo", { document, from, to });
  }

  hold(document: string, held: boolean) {
    return this.call<null>("hold", { document, held });
  }

  compare(document: string, from: number, to: number) {
    return this.call<Comparison>("compare", { document, from, to });
  }

  setArea(change: { drawing?: boolean; area?: Area | null; document?: string; page?: LayerId }) {
    return this.call<void>("setArea", change);
  }

  layersIn(expected: EditorDocument, area: Area) {
    return this.call<{ count: number; layers: LayerRef[] }>("layersIn", { area, ...at(expected) });
  }

  placeImage(expected: EditorDocument | null, bytes: Uint8Array, into: ImagePlace, turn?: string) {
    return this.send("placeImage", { ...into, turn, expected: expected?.position ?? null }, bytes) as Promise<EditorReply<PlacedImage>>;
  }

  original(expected: EditorDocument | null, layer: LayerId) {
    return this.call<{ data: string; width: number; height: number }>("original", { layer, ...at(expected) });
  }

  image({ expected, ...request }: ImageRequest & { expected?: EditorDocument | null } = {}) {
    return this.call<EditorImage>("image", { ...request, ...at(expected) });
  }

  inspect<T>(params: object) {
    return this.send("inspect", params) as Promise<EditorReply<T>>;
  }

  cancelEdits(turn: string) {
    return this.call<null>("cancelEdits", { turn });
  }

  commands(expected?: EditorDocument | null) {
    return this.call<EditorCommand[]>("commands", at(expected));
  }

  upright(bytes: Uint8Array) {
    return this.call<Uint8Array>("upright", {}, bytes);
  }

  decode(bytes: Uint8Array, asStored = false) {
    return this.call<Uint8Array>("decode", { asStored }, bytes);
  }

  open(name: string, bytes: Uint8Array) {
    return this.run<{ repairs?: string[]; warnings?: string[] }>("file.open", { name }, bytes);
  }

  openFile(path: string) {
    return this.call<null>("open", { path });
  }

  menu(command: string) {
    return this.call<null>("menu", { command });
  }

  close(until: number) {
    return this.call<null>("close", { until });
  }

  stay() {
    return this.call<null>("stay", {});
  }

  documents() {
    return this.call<OpenDocument[]>("documents", {});
  }

  private async call<T>(method: string, params: object, bytes?: Uint8Array) {
    const { result, error } = await this.send(method, params, bytes);
    if (error !== undefined) throw new Error(error);
    return result as T;
  }

  private send(method: string, params: object, bytes?: Uint8Array) {
    const contents = this.contents;
    if (!contents) return Promise.reject<EditorReply>(new Error("The editor is not running."));
    const id = this.nextId++;
    return new Promise<EditorReply>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      contents.send("editor:call", id, method, params, bytes);
    });
  }

  private setState(state: EditorState) {
    this.state = state;
    this.emit("state", state);
  }
}
