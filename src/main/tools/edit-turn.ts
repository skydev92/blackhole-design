import type { AgentEdit } from "@shared/chat";
import { type Area, DOCUMENT_CHANGED, documentInFront, type EditorDocument, type EditorReply, STOPPED } from "@shared/editor";
import type { EditorBridge } from "../editor/bridge";

const ENDED = "This reply has ended.";
const LEFT_OUT = "The person left the design out of this message. If you need it, ask them to add it again above the message box.";
const MAX_CALLS = 15;
const ENOUGH = `You have used all ${MAX_CALLS} editor steps for this reply. Stop now, and tell the person what is done and what is left.`;
const PICTURE_SIDE = 1024;
const MARGIN = 24;

type Changes = Pick<AgentEdit, "documentKey" | "documentName" | "before" | "after" | "mixed">;

const withMargin = ([x, y, width, height]: Area): Area => [x - MARGIN, y - MARGIN, width + 2 * MARGIN, height + 2 * MARGIN];

const changedSince = (document: EditorDocument | null | undefined) =>
  new Error(
    `The person changed the design or the selection while you were working. ${document ? `The design is now at revision ${document.revision}. ` : ""}Call editor_context without a layer, then continue from there.`,
  );

export class EditTurn {
  private readonly changes = new Map<string, Changes>();
  private outdated = false;
  private closed = false;
  private calls = 0;
  refreshes = 0;
  private queue: Promise<unknown> = Promise.resolve();
  toolPath: string | undefined;
  private subject: EditorDocument | null;

  constructor(
    readonly turnId: string,
    private readonly bridge: EditorBridge,
    private seen: EditorDocument | null,
    private readonly leftOut: boolean,
    private readonly savePicture: (png: Uint8Array) => Promise<string>,
  ) {
    this.subject = seen;
  }

  context<T>(params: object, whole: boolean) {
    return this.enqueue(async () => {
      this.count();
      const { result, error, document = null } = await this.bridge.inspect<T>(params);
      if (document && this.subject && document.key !== this.subject.key)
        throw new Error(
          `The person switched to another design. This reply is about ${this.subject.name}. Stop, and ask the person to go back to it.`,
        );
      this.subject ??= document;
      const moved = JSON.stringify(document?.position) !== JSON.stringify(this.seen?.position);
      if (!whole && (moved || this.outdated)) throw this.changed(document);
      if (document && (error !== undefined || !result)) throw new Error(error ?? "There is no such layer.");
      const unexpected = moved && !this.outdated;
      if (moved) this.refreshes += 1;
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

  change<T>(refreshes: number, work: (expected: EditorDocument) => Promise<EditorReply<T>>) {
    return this.enqueue(async () => {
      this.count();
      this.checkCurrent();
      if (refreshes !== this.refreshes) throw changedSince(this.seen);
      const before = this.seen;
      if (!before) throw new Error("No design is open. Ask the person to open or create one.");
      const { result, error, document } = await work(before);
      if (error === STOPPED) throw new Error(ENDED);
      if (error === DOCUMENT_CHANGED || !document) throw this.changed(document);
      this.seen = document;
      if (document.key === before.key && document.revision !== before.revision) this.record(before, document);
      if (error !== undefined) throw new Error(error);
      return result as T;
    });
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

  private count() {
    if (this.closed) throw new Error(ENDED);
    if (++this.calls > MAX_CALLS) throw new Error(ENOUGH);
    if (this.leftOut) throw new Error(LEFT_OUT);
  }

  private checkCurrent() {
    if (this.outdated) throw this.changed();
  }

  private record(before: EditorDocument, after: EditorDocument) {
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
