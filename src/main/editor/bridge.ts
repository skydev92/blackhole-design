import { EventEmitter } from "node:events";
import type { MessageContext } from "@shared/chat";
import type { Comparison, EditorCommand, EditorDocument, EditorImage, EditorReply, EditorState, ImageRequest } from "@shared/editor";
import { ipcMain, type WebContents } from "electron";

const NO_DOCUMENT: EditorState = { document: null, unsaved: [], home: false };

const at = (expected: EditorDocument | null | undefined) => (expected === undefined ? {} : { expected: expected?.position ?? null });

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

  run<T = unknown>(command: string, params: object = {}, bytes?: Uint8Array) {
    return this.call<T>("run", { command, params }, bytes);
  }

  change<T>(expected: EditorDocument | null, command: string, params: object, turn?: string) {
    return this.send("run", { command, params, turn, expected: expected?.position ?? null }) as Promise<EditorReply<T>>;
  }

  finishEdit(document: string, expected?: unknown) {
    return this.send("finishEdit", { document, ...(expected !== undefined && { expected }) });
  }

  show({ documentKey, page, layers, identity }: Pick<MessageContext, "documentKey" | "page" | "layers" | "identity">) {
    return this.send("show", { document: documentKey, page, layers, identity });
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

  image({ expected, ...request }: ImageRequest & { expected?: EditorDocument | null } = {}) {
    return this.call<EditorImage>("image", { ...request, ...at(expected) });
  }

  inspect<T>(params: object) {
    return this.send("inspect", params) as Promise<EditorReply<T>>;
  }

  cancelEdits(turn: string) {
    return this.call<null>("cancelEdits", { turn });
  }

  commands(expected: EditorDocument | null) {
    return this.call<EditorCommand[]>("commands", at(expected));
  }

  decode(bytes: Uint8Array) {
    return this.call<Uint8Array>("decode", {}, bytes);
  }

  open(name: string, bytes: Uint8Array) {
    return this.run<{ repairs?: string[]; warnings?: string[] }>("file.open", { name }, bytes);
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
