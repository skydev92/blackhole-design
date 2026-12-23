import { readFile } from "node:fs/promises";
import type { AgentEdit } from "@shared/chat";
import { type Area, DOCUMENT_CHANGED, type EditorDocument } from "@shared/editor";
import type { EditorBridge } from "../editor/bridge";
import { frameAround } from "../editor/frame";
import { layerList } from "./inspect";

const sizeOf = ({ width, height }: EditorDocument) => `${width}x${height}`;

const ENDED = "This reply has ended.";
const PICTURE_SIDE = 1024;

type Changes = Pick<AgentEdit, "documentKey" | "documentName" | "before" | "after" | "created" | "mixed">;
type Snapshot = { size: string; area: Area | undefined; png: Uint8Array | undefined; layers: Set<number> };
type Apply = <T>(method: "run" | "open" | "place", params: object, bytes?: Uint8Array) => Promise<T>;

export class EditTurn {
  private readonly changes = new Map<string, Changes>();
  private readonly snapshots = new Map<string, Snapshot>();
  private outdated = false;
  private closed = false;
  private queue: Promise<unknown> = Promise.resolve();
  codexRequest: string | undefined;

  constructor(
    readonly turnId: string,
    private readonly bridge: EditorBridge,
    private readonly images: Map<string, string>,
    private seen: EditorDocument | null,
    private readonly savePicture: (png: Uint8Array) => Promise<string>,
  ) {}

  context() {
    return this.enqueue(async () => {
      this.checkOpen();
      const inspected = this.bridge.state.document && (await this.bridge.inspect());
      this.seen = inspected?.document ?? null;
      this.outdated = false;
      return inspected;
    });
  }

  look<T>(work: (expected: EditorDocument | null) => Promise<T>) {
    return this.enqueue(async () => {
      this.check();
      return work(this.seen).catch((error: Error) => {
        if (error.message !== DOCUMENT_CHANGED) throw error;
        this.outdated = true;
        throw this.changed();
      });
    });
  }

  change<T>(work: (apply: Apply, document: EditorDocument | null) => Promise<T>) {
    return this.enqueue(async () => {
      this.check();
      const start = this.seen;
      if (start && !this.snapshots.has(start.key)) this.snapshots.set(start.key, await this.snapshot(start).catch(() => this.lost()));
      return work(this.apply, start).finally(() => {
        if (start && !this.changes.has(start.key)) this.snapshots.delete(start.key);
      });
    });
  }

  close() {
    this.closed = true;
  }

  addImage(name: string, path: string) {
    this.images.set(name, path);
  }

  async image(name: string) {
    const path = this.images.get(name);
    if (path) return { name, bytes: await readFile(path) };
    const names = [...this.images.keys()].join(", ") || "none";
    throw new Error(`There is no image called ${JSON.stringify(name)}. Available images: ${names}.`);
  }

  finish(): Promise<AgentEdit[]> {
    this.close();
    return this.enqueue(async () => {
      const edits: AgentEdit[] = [];
      for (const changes of this.changes.values()) {
        if (changes.before !== changes.after) edits.push({ ...changes, ...(await this.result(changes)) });
      }
      return edits;
    });
  }

  private async result({ documentKey, before, after }: Changes): Promise<Pick<AgentEdit, "pictures" | "newLayers">> {
    const nothing = { pictures: null, newLayers: [] };
    const start = before === null ? undefined : this.snapshots.get(documentKey);
    if (this.seen?.key !== documentKey || this.seen.historyState !== after) return nothing;
    const resized = start !== undefined && start.size !== sizeOf(this.seen);
    try {
      const [picture, inspected] = await Promise.all([
        this.bridge.image({ area: resized ? undefined : start?.area, maxSide: PICTURE_SIDE, expected: this.seen }).catch(() => undefined),
        this.bridge.inspect(),
      ]);
      if (inspected.document?.key !== documentKey || inspected.document.historyState !== after) return nothing;
      const newLayers = layerList(inspected.layers).flatMap(({ id, name }) => (start?.layers.has(id) ? [] : [{ id, name }]));
      const comparable = start?.png && !(resized && start.area) ? await this.savePicture(start.png) : null;
      const pictures = picture ? { before: comparable, after: await this.savePicture(picture.png) } : null;
      return { pictures, newLayers: start ? newLayers : [] };
    } catch {
      return nothing;
    }
  }

  private async snapshot(document: EditorDocument): Promise<Snapshot> {
    const area = document.selection ? frameAround(document.selection, document) : undefined;
    const [picture, inspected] = await Promise.all([
      this.bridge.image({ area, maxSide: PICTURE_SIDE, expected: document }).catch(() => undefined),
      this.bridge.inspect(),
    ]);
    return { size: sizeOf(document), area, png: picture?.png, layers: new Set(layerList(inspected.layers).map(({ id }) => id)) };
  }

  private changed() {
    const { document } = this.bridge.state;
    const now = document ? `It is now at revision ${document.revision}.` : "No document is open now.";
    return new Error(
      `The person changed the document while you were working. ${now} Call editor_context, then continue from what is there.`,
    );
  }

  private lost(): never {
    this.outdated = true;
    throw this.changed();
  }

  private checkOpen() {
    if (this.closed) throw new Error(ENDED);
  }

  private check() {
    this.checkOpen();
    if (this.outdated) throw this.changed();
  }

  private readonly apply: Apply = async <T>(method: "run" | "open" | "place", params: object, bytes?: Uint8Array) => {
    this.check();
    const before = this.seen;
    const { result, error, document } = await this.bridge.change(before, method, params, bytes);
    this.outdated = error === DOCUMENT_CHANGED || document === undefined;
    if (document === undefined || this.outdated) throw this.changed();
    this.seen = document;
    if (document) this.record(before, document);
    if (document && document.key !== before?.key && !this.snapshots.has(document.key))
      await this.snapshot(document).then(
        (snapshot) => this.snapshots.set(document.key, snapshot),
        () => undefined,
      );
    if (error !== undefined) throw new Error(error);
    return result as T;
  };

  private record(before: EditorDocument | null, after: EditorDocument) {
    const same = before?.key === after.key ? before : undefined;
    if (same?.historyState === after.historyState) return;
    const earlier = this.changes.get(after.key);
    this.changes.set(after.key, {
      documentKey: after.key,
      documentName: after.name,
      before: earlier?.before ?? same?.historyState ?? null,
      created: earlier ? earlier.created : !same,
      after: after.historyState,
      mixed: earlier ? earlier.mixed || earlier.after !== same?.historyState : false,
    });
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
