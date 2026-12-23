import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, join, relative } from "node:path";
import type { AgentId } from "@shared/agent";
import type { AgentEdit } from "@shared/chat";
import { documentInFront, type EditorDocument, type OpenDocument } from "@shared/editor";
import { type Did, OUTSIDE_PICTURES, type OutsideWork } from "@shared/outside";
import { saveFile } from "../../chat/store";
import type { EditorBridge } from "../../editor/bridge";
import { isInside } from "../../files/disk";
import type { Stamp } from "../../files/jobs";
import type { Desk, Worker } from "../desk";
import { EditTurn, isSamePlace } from "../edit-turn";
import { chatApps, isWithin, rememberFolder } from "./access";
import { type Agree, CallFiles } from "./files";
import type { Questions } from "./questions";
import { OwnSteps } from "./steps";

export const AGENT_NAMES: Record<AgentId, string> = { claude: "Claude Code", codex: "Codex" };

const WAITING =
  "The person has not answered yet. Tell them that Blackhole Design is asking for permission in its window, and call the tool again when they say that they answered.";
const REFUSED = "The person did not allow this. Do not try again. Ask them what they want to do.";
const UNREAD = "You have not read the open design in this chat yet. Call editor_context, then make your change.";
const LATE = "The editor took too long to answer. Call app_status again.";
const MOVED = "The design changed while the app waited for the person. Call editor_context, then continue from there.";
const STOPPED = "The person stopped you in Blackhole Design. Do not try again. Tell them what is done and what is left.";

const JOB_ENDS_AFTER = 60_000;
const YIELDS_AFTER = 10_000;
const MOST_CHANGES = 300;

export class Grant {
  readonly id = randomUUID();
  private readonly designs = new Set<string>();
  private allowed = false;

  constructor(
    readonly agent: AgentId,
    readonly folder: string | undefined,
  ) {}

  get asks() {
    return chatApps()[this.agent]?.asks !== false;
  }

  get isGiven() {
    return !this.asks || this.allowed || (this.folder !== undefined && chatApps()[this.agent]?.editsIn.includes(this.folder) === true);
  }

  give(design: string | undefined) {
    if (!this.asks) return;
    this.allowed = true;
    if (this.folder !== undefined) rememberFolder(this.agent, this.folder);
    if (design !== undefined) this.worksOn(design);
  }

  worksOn(design: string) {
    this.designs.add(design);
  }

  covers({ key, path, blank }: Pick<OpenDocument, "key" | "path" | "blank">) {
    return blank || !this.asks || this.designs.has(key) || (path !== null && isWithin(this.folder, path));
  }
}

const short = (folder: string) => (isInside(homedir(), folder) ? join("~", relative(homedir(), folder)) : folder);

const orWaiting = <T>(work: Promise<T>, signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    const late = () => reject(new Error(WAITING));
    if (signal.aborted) late();
    signal.addEventListener("abort", late, { once: true });
    work.then(resolve, reject);
  });

type Question = { message: string; detail: string };

export type Needs = { changes: boolean; usesFront: boolean; endsJob: boolean; informs: boolean };

export type OutsideCall = {
  name: string;
  grant: Grant;
  steps: OwnSteps;
  reviews: Map<string, string>;
  turn: EditTurn;
  files: CallFiles;
  signal: AbortSignal;
  note(did: Did, name: string): void;
  permit(designs: OpenDocument[]): Promise<void>;
  agree: Agree;
};

export type Done = { edits: AgentEdit[]; notes: { did: Did; names: string[] }[] };

export type Surroundings = {
  bridge: EditorBridge;
  desk: Desk;
  questions: Questions;
  onChange(): void;
  onResult(agent: AgentId, done: Done): void;
  onRenamed(design: string, before: number, after: Pick<EditorDocument, "name" | "revision">): void;
};

export class OutsideSession implements Worker {
  readonly id = randomUUID();
  readonly name: string;
  private open = new AbortController();
  private readonly asking = new Map<string, Promise<void>>();
  private readonly refused = new Set<string>();
  private readonly agreed = new Set<string>();
  private readonly notes = new Map<Did, Set<string>>();
  private readonly made = new Map<string, Stamp>();
  private readonly steps = new OwnSteps();
  private readonly reviews = new Map<string, string>();
  private readonly left = new Map<string, EditorDocument>();
  private turn: EditTurn | undefined;
  private seen: EditorDocument | null | undefined;
  private state: "idle" | "working" | "stopped" = "idle";
  private hidden = false;
  private hasRead = false;
  private ending = false;
  private running = 0;
  private readings = 0;
  private changes = 0;
  private lastCall = 0;
  private quiet: NodeJS.Timeout | undefined;

  constructor(
    readonly chat: string,
    readonly grant: Grant,
    private readonly around: Surroundings,
  ) {
    this.name = AGENT_NAMES[grant.agent];
  }

  get work(): OutsideWork | undefined {
    if (this.state === "idle" || this.hidden) return undefined;
    return { id: this.id, agent: this.grant.agent, folder: this.grant.folder ?? null, stopped: this.state === "stopped" };
  }

  private get asker() {
    const { folder } = this.grant;
    return folder === undefined ? this.name : `${this.name} from ${short(folder)}`;
  }

  private get place() {
    return JSON.stringify([documentInFront(this.around.bridge.state)?.position, this.readings + (this.turn?.refreshes ?? 0)]);
  }

  async allow(signal: AbortSignal) {
    if (this.state === "stopped") {
      this.hidden = false;
      this.around.onChange();
      throw new Error(STOPPED);
    }
    if (this.grant.isGiven) return;
    const design = documentInFront(this.around.bridge.state);
    const { folder } = this.grant;
    const files = folder === undefined ? "" : ` and the design files in ${short(folder)}`;
    const detail = design
      ? `It can then read and change the open design “${design.name}”${files}.`
      : `No design is open now. It can then read and change designs that you allow${files}.`;
    const question = { message: `${this.name} wants to use Blackhole Design.`, detail };
    await this.ask("", question, signal, () => this.grant.give(design?.blank ? undefined : design?.key));
  }

  async use<T extends { isError?: boolean }>(
    { changes, usesFront, endsJob, informs }: Needs,
    signal: AbortSignal,
    run: (call: OutsideCall) => Promise<T>,
  ) {
    if (changes && usesFront && !this.hasRead && this.state !== "stopped" && documentInFront(this.around.bridge.state))
      throw new Error(UNREAD);
    const { place } = this;
    await this.allow(signal);
    if (usesFront) for (let design = this.unallowed(); design; design = this.unallowed()) await this.permitDesign(design, signal);
    if (this.running && (endsJob || (changes && this.ending)))
      throw new Error("Other calls of this chat are still running. Call this again when they are done.");
    if (endsJob) await this.finish();
    if (changes && usesFront && place !== this.place) throw new Error(MOVED);
    if (changes) this.begin();
    clearTimeout(this.quiet);
    this.running += 1;
    const { signal: stopped } = this.open;
    this.ending ||= endsJob;
    const { grant } = this;
    const files = new CallFiles(grant.folder, this.made, (file) => this.note("saved", basename(file)));
    try {
      const result = await run({
        name: this.asker,
        grant,
        steps: this.steps,
        reviews: this.reviews,
        turn: this.editing(),
        files,
        signal,
        note: (did, name) => this.note(did, name),
        permit: async (designs) => {
          for (const design of designs) if (!grant.covers(design)) await this.permitDesign(design, signal);
        },
        agree: async (subject, question) => {
          if (!grant.asks || this.agreed.delete(subject)) return;
          await this.ask(subject, question, signal, () => {
            if (grant.asks) this.agreed.add(subject);
          });
          this.agreed.delete(subject);
        },
      });
      if (stopped.aborted) throw new Error(STOPPED);
      if (informs && !result.isError && !signal.aborted) this.hasRead = true;
      return result;
    } finally {
      files.end();
      this.running -= 1;
      this.rest();
    }
  }

  async look<T extends { isError?: boolean }>(signal: AbortSignal, run: () => Promise<T>) {
    await this.allow(signal);
    const { signal: stopped } = this.open;
    const result = await run();
    if (stopped.aborted) throw new Error(STOPPED);
    if (result.isError) return result;
    if (signal.aborted) throw new Error(LATE);
    this.saw();
    return result;
  }

  private saw() {
    this.hasRead = true;
    const front = documentInFront(this.around.bridge.state);
    const reported = front && this.grant.covers(front) ? front : null;
    if (this.turn) this.turn.saw(reported);
    else if (this.seen === undefined) this.seen = reported;
    else if (!isSamePlace(this.seen, reported)) this.seen = null;
    this.rest();
  }

  private rest() {
    this.lastCall = Date.now();
    clearTimeout(this.quiet);
    if (!this.running && (this.ending || this.changes >= MOST_CHANGES)) this.finish();
    else if (!this.running && this.state === "working") this.quiet = setTimeout(() => this.finish(), JOB_ENDS_AFTER);
  }

  yields() {
    if (this.running || Date.now() - this.lastCall < YIELDS_AFTER) return false;
    this.finish();
    return true;
  }

  stop() {
    this.open.abort();
    this.turn?.stop();
    this.finish();
    this.seen = null;
    this.state = "stopped";
    this.around.onChange();
  }

  resume() {
    this.open = new AbortController();
    this.state = "idle";
    this.hidden = false;
    this.around.onChange();
  }

  hide() {
    this.hidden = true;
    this.around.onChange();
  }

  end() {
    this.stop();
    this.hide();
  }

  private unallowed() {
    const design = documentInFront(this.around.bridge.state);
    return design && !this.grant.covers(design) ? design : undefined;
  }

  private begin() {
    const busy = this.around.desk.take(this);
    if (busy) throw new Error(`${busy} is working on a design now. Wait a moment and try again, or tell the person.`);
    this.changes += 1;
    if (this.state === "working") return;
    this.state = "working";
    this.around.onChange();
  }

  private note(did: Did, name: string) {
    this.notes.set(did, (this.notes.get(did) ?? new Set()).add(name));
  }

  private async finish() {
    clearTimeout(this.quiet);
    const { turn } = this;
    const notes = [...this.notes].map(([did, names]) => ({ did, names: [...names] }));
    this.notes.clear();
    if (turn) this.seen = turn.lastSeen;
    this.readings += turn?.refreshes ?? 0;
    this.turn = undefined;
    this.changes = 0;
    this.ending = false;
    this.state = "idle";
    this.around.desk.release(this);
    this.around.onChange();
    const edits = (await turn?.finish()) ?? [];
    if (edits.length || notes.length) this.around.onResult(this.grant.agent, { edits, notes });
  }

  private async ask(subject: string, question: Question, signal: AbortSignal, onYes: () => void) {
    if (!this.refused.has(subject)) {
      const asking = this.asking.get(subject) ?? this.put(subject, question, onYes).finally(() => this.asking.delete(subject));
      this.asking.set(subject, asking);
      await orWaiting(asking, signal);
      if (this.open.signal.aborted) throw new Error(STOPPED);
    }
    if (this.refused.has(subject)) throw new Error(REFUSED);
  }

  private async put(subject: string, question: Question, onYes: () => void) {
    const { signal } = this.open;
    const about = subject || documentInFront(this.around.bridge.state)?.key;
    if (await this.around.questions.ask(`${this.grant.id} ${about}`, { agent: this.grant.agent, ...question }, signal)) onYes();
    else if (!signal.aborted) this.refused.add(subject);
  }

  private permitDesign({ key, name }: Pick<OpenDocument, "key" | "name">, signal: AbortSignal) {
    const question = { message: `${this.asker} wants to use “${name}”.`, detail: "It can then read and change this design." };
    return this.ask(key, question, signal, () => this.grant.give(key));
  }

  private editing() {
    const { grant, steps } = this;
    this.turn ??= new EditTurn(
      randomUUID(),
      this.around.bridge,
      new Map(),
      undefined,
      this.seen === undefined ? documentInFront(this.around.bridge.state) : this.seen,
      false,
      async (png) => {
        const file = `${randomUUID()}.png`;
        await saveFile(OUTSIDE_PICTURES, file, png);
        return file;
      },
      {
        covers: (design) => grant.covers(design),
        worksOn: (design) => {
          if (grant.asks) grant.worksOn(design);
        },
        stepped: (design, before, after) => steps.stepped(design, before, after),
        renamed: (design, before, after) => {
          steps.renamed(design, before, after.revision);
          this.around.onRenamed(design, before, after);
        },
      },
      this.left,
    );
    return this.turn;
  }
}
