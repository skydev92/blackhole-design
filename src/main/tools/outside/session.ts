import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import type { AgentId } from "@shared/agent";
import type { AgentEdit } from "@shared/chat";
import { documentInFront, type EditorDocument, type OpenDocument } from "@shared/editor";
import { OUTSIDE_PICTURES, type OutsideWork } from "@shared/outside";
import { saveFile } from "../../chat/store";
import type { EditorBridge } from "../../editor/bridge";
import { isInside } from "../../files/disk";
import type { Desk, Worker } from "../desk";
import { EditTurn, isSamePlace } from "../edit-turn";
import { chatApps, isWithin, rememberFolder } from "./access";
import type { Questions } from "./questions";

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

  get isGiven() {
    return this.allowed || (this.folder !== undefined && chatApps()[this.agent]?.editsIn.includes(this.folder) === true);
  }

  give(design: string | undefined) {
    this.allowed = true;
    if (this.folder !== undefined) rememberFolder(this.agent, this.folder);
    if (design !== undefined) this.worksOn(design);
  }

  worksOn(design: string) {
    this.designs.add(design);
  }

  covers({ key, path, blank }: Pick<OpenDocument, "key" | "path" | "blank">) {
    return blank || this.designs.has(key) || (path !== null && isWithin(this.folder, path));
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

export type Surroundings = {
  bridge: EditorBridge;
  desk: Desk;
  questions: Questions;
  onChange(): void;
  onResult(agent: AgentId, edits: AgentEdit[]): void;
};

export class OutsideSession implements Worker {
  readonly id = randomUUID();
  readonly name: string;
  private open = new AbortController();
  private asking: Promise<void> | undefined;
  private readonly refused = new Set<string>();
  private turn: EditTurn | undefined;
  private seen: EditorDocument | null | undefined;
  private state: "idle" | "working" | "stopped" = "idle";
  private hidden = false;
  private hasRead = false;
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

  private get place() {
    return JSON.stringify([documentInFront(this.around.bridge.state)?.position, this.readings + (this.turn?.refreshes ?? 0)]);
  }

  async allow(signal: AbortSignal) {
    if (this.state === "stopped") {
      this.hidden = false;
      this.around.onChange();
      throw new Error(STOPPED);
    }
    if (!this.grant.isGiven) await this.request("", signal);
  }

  async use<T extends { isError?: boolean }>(
    kind: "reads" | "changes" | "neither",
    signal: AbortSignal,
    run: (turn: EditTurn) => Promise<T>,
  ) {
    const changes = kind === "changes";
    if (changes && !this.hasRead && this.state !== "stopped") throw new Error(UNREAD);
    const { place } = this;
    await this.allow(signal);
    for (let design = this.unallowed(); design; design = this.unallowed()) await this.request(design.key, signal);
    if (changes && place !== this.place) throw new Error(MOVED);
    if (changes) this.begin();
    clearTimeout(this.quiet);
    this.running += 1;
    const { signal: stopped } = this.open;
    try {
      const result = await run(this.editing());
      if (stopped.aborted) throw new Error(STOPPED);
      if (kind === "reads" && !result.isError && !signal.aborted) this.hasRead = true;
      return result;
    } finally {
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
    if (!this.running && this.changes >= MOST_CHANGES) this.finish();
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

  private finish() {
    clearTimeout(this.quiet);
    const { turn } = this;
    if (turn) this.seen = turn.lastSeen;
    this.readings += turn?.refreshes ?? 0;
    this.turn = undefined;
    this.changes = 0;
    this.state = "idle";
    this.around.desk.release(this);
    this.around.onChange();
    void turn?.finish().then((edits) => edits.length && this.around.onResult(this.grant.agent, edits));
  }

  private async request(subject: string, signal: AbortSignal) {
    if (!this.refused.has(subject)) {
      this.asking ??= this.question(subject).finally(() => {
        this.asking = undefined;
      });
      await orWaiting(this.asking, signal);
      if (this.open.signal.aborted) throw new Error(STOPPED);
    }
    if (this.refused.has(subject)) throw new Error(REFUSED);
  }

  private async question(subject: string) {
    const design = documentInFront(this.around.bridge.state);
    const { agent, folder } = this.grant;
    const files = folder === undefined ? "" : ` and the design files in ${short(folder)}`;
    const question = subject
      ? {
          message: `${this.name}${folder === undefined ? "" : ` from ${short(folder)}`} wants to use “${design?.name}”.`,
          detail: "It can then read and change this design.",
        }
      : {
          message: `${this.name} wants to use Blackhole Design.`,
          detail: design
            ? `It can then read and change the open design “${design.name}”${files}.`
            : `No design is open now. It can then read and change designs that you allow${files}.`,
        };
    const { signal } = this.open;
    if (await this.around.questions.ask(`${this.grant.id} ${subject || design?.key}`, { agent, ...question }, signal))
      this.grant.give(design?.blank ? undefined : design?.key);
    else if (!signal.aborted) this.refused.add(subject);
  }

  private editing() {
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
      this.grant,
    );
    return this.turn;
  }
}
