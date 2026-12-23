import { readFile } from "node:fs/promises";
import type { AgentEdit, MessageContext } from "@shared/chat";
import {
  type Area,
  DOCUMENT_CHANGED,
  documentInFront,
  type EditorDocument,
  type EditorReply,
  type LayerId,
  type PlacedImage,
  STOPPED,
} from "@shared/editor";
import type { EditorBridge } from "../editor/bridge";

const ENDED = "This reply has ended.";
const GIVEN_UP = "The chat app gave up on this call, so nothing was changed.";
const LEFT_OUT = "The person left the design out of this message. If you need it, ask them to add it again above the message box.";
const MAX_CALLS = 15;
const ENOUGH = `You have used all ${MAX_CALLS} editor steps for this reply. Stop now, and tell the person what is done and what is left.`;
const LOOKED = "You have already looked at this picture and nothing changed since. Correct it once if it is wrong, or finish your reply.";
const OTHER_DESIGN = "The person switched to another design just now. Call the tool again, so that they can allow it.";
const PICTURE_SIDE = 1024;
const MARGIN = 24;

export type Permission = {
  covers(document: EditorDocument): boolean;
  worksOn(document: string): void;
  stepped(document: string, before: number, after: number): void;
  renamed(document: string, before: number, after: Pick<EditorDocument, "name" | "revision">): void;
};

export function moved<T extends Pick<AgentEdit, "documentName" | "before" | "after">>(
  edit: T,
  from: number,
  { name, revision }: Pick<EditorDocument, "name" | "revision">,
): T {
  const now = (known: number) => (known === from ? revision : known);
  return { ...edit, documentName: name, before: now(edit.before), after: now(edit.after) };
}

export type Picture = string | Uint8Array | (() => Promise<Uint8Array>);

type Changes = Pick<AgentEdit, "documentKey" | "documentName" | "before" | "after" | "mixed">;

type Placement = {
  image: string;
  layer: LayerId | undefined;
  within: Set<string>;
  document: string;
  revision: number;
  base: number;
  hash: string;
  area: Area | null;
  corrected: boolean;
  lookedAt: number | undefined;
};

const withMargin = ([x, y, width, height]: Area): Area => [x - MARGIN, y - MARGIN, width + 2 * MARGIN, height + 2 * MARGIN];

const holds = ([x, y, width, height]: Area, [left, top, across, down]: Area) =>
  left >= x - 1 && top >= y - 1 && left + across <= x + width + 1 && top + down <= y + height + 1;

export const layerKey = (layer: LayerId) => `layer ${/0*(\d+)$/.exec(String(layer).trim().slice(-20))?.[1] ?? layer}`;

const changedSince = (document: EditorDocument | null | undefined) =>
  new Error(
    `The person changed the design or the selection while you were working. ${document ? `The design is now at revision ${document.revision}. ` : ""}Call editor_context without a layer, then continue from there.`,
  );

export const isSamePlace = (one: EditorDocument | null, other: EditorDocument | null) =>
  JSON.stringify(one?.position) === JSON.stringify(other?.position);

export function checkCall(call: AbortSignal | undefined) {
  if (call?.aborted) throw new Error(GIVEN_UP);
}

export type StepResult = "nothing" | "opens" | "keeps" | "edits";

export class EditTurn {
  private readonly changes = new Map<string, Changes>();
  private readonly placedIn = new Map<string, Map<string, Placement>>();
  private outdated = false;
  private reports: (EditorDocument | null)[] | undefined;
  private closed = false;
  private calls = 0;
  refreshes = 0;
  private queue: Promise<unknown> = Promise.resolve();
  toolPath: string | undefined;
  codexRequest: string | undefined;
  private subject: EditorDocument | null;

  constructor(
    readonly turnId: string,
    private readonly bridge: EditorBridge,
    private readonly images: Map<string, Picture>,
    private readonly about: MessageContext | null | undefined,
    private seen: EditorDocument | null,
    private readonly leftOut: boolean,
    private readonly savePicture: (png: Uint8Array) => Promise<string>,
    private readonly permission?: Permission,
    private readonly left = new Map<string, EditorDocument>(),
  ) {
    this.subject = seen;
  }

  private get placements() {
    const design = this.seen?.key ?? "";
    const placements = this.placedIn.get(design) ?? new Map<string, Placement>();
    this.placedIn.set(design, placements);
    return placements;
  }

  get lastSeen() {
    return this.outdated ? null : this.seen;
  }

  saw(document: EditorDocument | null) {
    if (this.reports) this.reports.push(document);
    else if (!isSamePlace(document, this.seen)) this.outdated = true;
  }

  context<T>(params: object, whole: boolean, call?: AbortSignal) {
    return this.enqueue(async () => {
      this.count();
      const { result, error, document = null } = await this.bridge.inspect<T>(params);
      checkCall(call);
      if (document && this.permission?.covers(document) === false) throw new Error(OTHER_DESIGN);
      if (!this.permission && document && this.subject && document.key !== this.subject.key)
        throw new Error(
          `The person switched to another design. This reply is about ${this.subject.name}. Stop, and ask the person to go back to it.`,
        );
      this.subject ??= document;
      const moved = !isSamePlace(document, this.seen);
      if (!whole && (moved || this.outdated)) throw this.changed(document);
      if (document && (error !== undefined || !result)) throw new Error(error ?? "There is no such layer.");
      const unexpected = moved && !this.outdated;
      if (moved || this.outdated) this.refreshes += 1;
      this.seen = document;
      this.outdated = false;
      return { result, document, unexpected };
    });
  }

  look<T>(work: (expected: EditorDocument | null) => Promise<T>) {
    return this.enqueue(async () => {
      this.count();
      this.checkCurrent();
      return work(this.seen).catch((error: Error) => {
        if (error.message !== DOCUMENT_CHANGED) throw error;
        throw this.changed();
      });
    });
  }

  looked({ page, revision }: EditorDocument, seen: Area, layer?: LayerId) {
    const inView = [...new Set(this.placements.values())].filter((placement) =>
      layer === undefined
        ? placement.within.has(layerKey(page.id)) && placement.area && holds(seen, placement.area)
        : placement.within.has(layerKey(layer)),
    );
    if (inView.length && inView.every(({ lookedAt }) => lookedAt === revision)) throw new Error(LOOKED);
    for (const placement of inView) placement.lookedAt = revision;
  }

  isPlaced = (layer: LayerId) => this.placements.has(layerKey(layer));

  checkPlacement(target: string) {
    const placement = this.placements.get(target);
    if (placement?.corrected)
      throw new Error("You have already corrected this picture once. Stop now, and tell the person what is done and what is left.");
    if (placement && placement.lookedAt === undefined)
      throw new Error("A picture is already there. Check it with editor_look, by its area or by its own layer, before you correct it.");
    return placement?.layer === undefined ? undefined : { layer: placement.layer, revision: placement.revision, base: placement.base };
  }

  placed(image: string, base: number, { key, revision }: EditorDocument, target: string, { layers, within, area, hash }: PlacedImage) {
    const same = [...this.placements].filter(([, placement]) => layers.some((layer) => layer === placement.layer)).map(([known]) => known);
    const targets = new Set([target, ...layers.map(layerKey), ...same]);
    const corrected = [...targets].some((known) => this.placements.has(known));
    const seenIn = new Set([...layers, ...within].map(layerKey));
    const placement = {
      image,
      layer: layers[0],
      within: seenIn,
      document: key,
      revision,
      base,
      hash,
      area,
      corrected,
      lookedAt: undefined,
    };
    for (const known of targets) this.placements.set(known, placement);
  }

  placedImages() {
    return this.enqueue(async () => {
      const images = new Set<string>();
      for (const { image, layer, hash, document: key } of new Set(
        [...this.placedIn.values()].flatMap((placements) => [...placements.values()]),
      )) {
        const { result, document } = await this.bridge
          .inspect({ id: layer, depth: 0 })
          .catch(() => ({ result: undefined, document: null }));
        if (document?.key !== key || JSON.stringify(result ?? null).includes(hash)) images.add(image);
      }
      return images;
    });
  }

  addImage(name: string, picture: Picture) {
    this.images.set(name, picture);
  }

  dropImage(name: string) {
    this.images.delete(name);
  }

  async image(name: string) {
    const picture = this.images.get(name);
    if (!picture) {
      const names = [...this.images.keys()].map((known) => JSON.stringify(known)).join(", ") || "none";
      throw new Error(`There is no picture called ${JSON.stringify(name)}. Available pictures: ${names}.`);
    }
    const read = typeof picture === "function" ? picture : async () => (typeof picture === "string" ? readFile(picture) : picture);
    const bytes = await this.bridge.upright(await read());
    this.checkOpen();
    return bytes;
  }

  areaIn(document: EditorDocument) {
    const { area, documentKey, page } = this.about ?? {};
    if (!area) return undefined;
    if (document.key === documentKey && document.page.id === page) return area;
    throw new Error("The marked area is on another page. Ask the person to go back to it, or to mark an area here.");
  }

  step<T>(work: (front: EditorDocument | null) => Promise<EditorReply<T>>, call?: AbortSignal, does: StepResult = "nothing") {
    return this.enqueue(async () => {
      this.count();
      checkCall(call);
      const front = documentInFront(this.bridge.state) ?? null;
      const current = !this.outdated && isSamePlace(this.seen, front);
      if (current && front) this.left.set(front.key, front);
      const { result, error, document, between } = await this.dispatch(front, () => work(front), call);
      if (error === DOCUMENT_CHANGED) throw this.changed(document);
      if (document === undefined) throw new Error(error);
      const stays = document?.key === front?.key;
      const known = stays ? current : does === "opens" || isSamePlace(document, this.left.get(document?.key ?? "") ?? null);
      this.seen = document;
      this.outdated = !known || between;
      this.refreshes += 1;
      if (front && document && stays && !between && document.revision !== front.revision) {
        if (does === "edits") this.record(front, document);
        else if (does === "keeps") this.renamed(front, document);
        else this.outdated = true;
      }
      if (error !== undefined) throw new Error(error);
      return { result: result as T, document };
    });
  }

  change<T>(refreshes: number, work: (expected: EditorDocument) => Promise<EditorReply<T>>, call?: AbortSignal) {
    return this.enqueue(async () => {
      this.count();
      checkCall(call);
      this.checkCurrent();
      if (refreshes !== this.refreshes) throw changedSince(this.seen);
      const before = this.seen;
      if (!before && documentInFront(this.bridge.state)) throw this.changed();
      if (!before) throw new Error("No design is open. Ask the person to open or create one.");
      const { result, error, document, between } = await this.dispatch(before, () => work(before), call);
      if (error === DOCUMENT_CHANGED || !document) throw this.changed(document);
      this.seen = document;
      if (between) this.outdated = true;
      if (document.key === before.key && document.revision !== before.revision) this.record(before, document);
      if (error !== undefined) throw new Error(error);
      return result as T;
    });
  }

  private async dispatch<T>(before: EditorDocument | null, work: () => Promise<EditorReply<T>>, call?: AbortSignal) {
    const reports: (EditorDocument | null)[] = [];
    this.reports = reports;
    const cancel = () => void this.bridge.cancelEdits(this.turnId).catch(() => undefined);
    call?.addEventListener("abort", cancel, { once: true });
    const isNew = (...known: (EditorDocument | null)[]) => reports.some((report) => !known.some((place) => isSamePlace(place, report)));
    try {
      const reply = await work();
      if (reply.error !== STOPPED) return { ...reply, between: isNew(before, reply.document ?? null) };
    } catch (error) {
      this.outdated ||= isNew(before);
      throw error;
    } finally {
      call?.removeEventListener("abort", cancel);
      this.reports = undefined;
    }
    this.outdated ||= isNew(before);
    checkCall(call);
    throw new Error(ENDED);
  }

  stop() {
    this.closed = true;
    this.bridge.cancelEdits(this.turnId).catch(() => undefined);
  }

  finish(): Promise<AgentEdit[]> {
    this.closed = true;
    return this.enqueue(async () => {
      const edits: AgentEdit[] = [];
      for (const changes of this.changes.values()) {
        if (changes.before !== changes.after) edits.push({ ...changes, ...(await this.result(changes)) });
      }
      return edits;
    });
  }

  private async result({
    documentKey,
    before,
    after,
  }: Changes): Promise<Pick<AgentEdit, "pictures" | "added" | "changed" | "removed" | "shown">> {
    const nothing = { count: 0, layers: [] };
    try {
      const { page, area, ...layers } = await this.bridge.compare(documentKey, before, after);
      if (!page || !area) return { pictures: null, ...layers };
      const picture = async (revision: number) => {
        const { png } = await this.bridge.image({
          document: documentKey,
          page,
          revision,
          area: withMargin(area),
          maxSide: PICTURE_SIDE,
          maxScale: 2,
        });
        return this.savePicture(png);
      };
      return { pictures: { before: await picture(before).catch(() => null), after: await picture(after) }, ...layers };
    } catch {
      return { pictures: null, added: nothing, changed: nothing, removed: nothing, shown: [] };
    }
  }

  private changed(document: EditorDocument | null | undefined = documentInFront(this.bridge.state)) {
    this.outdated = true;
    return changedSince(document);
  }

  checkOpen() {
    if (this.closed) throw new Error(ENDED);
  }

  private count() {
    this.checkOpen();
    if (++this.calls > MAX_CALLS && !this.permission) throw new Error(ENOUGH);
    if (this.leftOut) throw new Error(LEFT_OUT);
  }

  private checkCurrent() {
    if (this.seen && this.permission?.covers(this.seen) === false) throw new Error(OTHER_DESIGN);
    if (this.outdated) throw this.changed();
  }

  renamed({ key, revision }: Pick<EditorDocument, "key" | "revision">, after: Pick<EditorDocument, "name" | "revision">) {
    this.permission?.renamed(key, revision, after);
    const own = this.changes.get(key);
    if (own) this.changes.set(key, moved(own, revision, after));
  }

  private record(before: EditorDocument, after: EditorDocument) {
    this.permission?.worksOn(after.key);
    this.permission?.stepped(after.key, before.revision, after.revision);
    const earlier = this.changes.get(after.key);
    this.changes.set(after.key, {
      documentKey: after.key,
      documentName: after.name,
      before: earlier?.before ?? before.revision,
      after: after.revision,
      mixed: earlier ? earlier.mixed || earlier.after !== before.revision : false,
    });
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
