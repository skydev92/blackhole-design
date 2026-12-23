import { EventEmitter } from "node:events";
import type {
  Area,
  EditorCommand,
  EditorDocument,
  EditorImage,
  EditorInspection,
  EditorReply,
  EditorState,
  Placement,
} from "@shared/editor";
import { ipcMain, type WebContents } from "electron";

const NO_DOCUMENT: EditorState = { document: null, unsaved: [] };

type Pending = { resolve: (reply: EditorReply) => void; reject: (error: Error) => void };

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
    ipcMain.on("editor:state", (event, state: EditorState) => {
      if (event.sender === this.contents) this.setState(state);
    });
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

  run<T = unknown>(command: string, params: object = {}) {
    return this.call<T>("run", { command, params });
  }

  change<T>(expected: EditorDocument | null, method: "run" | "open" | "place" | "restoreSelection", params: object, bytes?: Uint8Array) {
    return this.send(method, { ...params, expected: expected?.position ?? null }, bytes) as Promise<EditorReply<T>>;
  }

  goTo(document: string, from: string, to: string) {
    return this.call<null>("goTo", { document, from, to });
  }

  keepSelection(expected: EditorDocument) {
    return this.call<number>("keepSelection", { expected: expected.position });
  }

  async image(
    request: {
      area?: Area | undefined;
      layer?: number | undefined;
      maxSide?: number;
      fadeOutside?: boolean;
      expected?: EditorDocument | null;
    } = {},
  ) {
    const { layer, maxSide } = request;
    const numbers = [...(request.area ?? []), layer, maxSide].filter((value) => value !== undefined);
    if (!numbers.every(Number.isSafeInteger)) throw new Error("The area and the layer must be whole numbers.");
    const [x, y, width, height] = request.area ?? [];
    return this.call<EditorImage>("image", {
      x,
      y,
      width,
      height,
      layer,
      maxSide,
      fadeOutside: request.fadeOutside,
      expected: request.expected === null ? null : request.expected?.position,
    });
  }

  async inspect() {
    const { result, error, document = null } = await this.send("inspect", {});
    if (error !== undefined) throw new Error(error);
    return { ...(result as EditorInspection), document };
  }

  commands(expected: EditorDocument | null) {
    return this.call<EditorCommand[]>("commands", { expected: expected?.position ?? null });
  }

  decode(name: string, bytes: Uint8Array) {
    return this.call<EditorImage>("decode", { name }, bytes);
  }

  open(name: string, bytes: Uint8Array) {
    return this.call<string[]>("open", { name }, bytes);
  }

  openPaths(paths: string[]) {
    return this.call<null>("openPaths", { paths });
  }

  autosave() {
    return this.call<null>("autosave", {});
  }

  place(name: string, bytes: Uint8Array, placement: Placement = {}) {
    return this.call<{ layer: number }>("place", { name, ...placement }, bytes);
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
