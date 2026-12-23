import { randomUUID } from "node:crypto";
import type { AgentId } from "@shared/agent";
import { documentInFront, type EditorDocument, type OpenDocument } from "@shared/editor";
import { saveFile } from "../../chat/store";
import type { EditorBridge } from "../../editor/bridge";
import { EditTurn } from "../edit-turn";
import { editorTools } from "../editor-tools";
import type { Tool } from "../server";
import { chatApps, isWithin, rememberFolder } from "./access";

export const AGENT_NAMES: Record<AgentId, string> = { claude: "Claude Code", codex: "Codex" };

const WAITING =
  "The person has not answered yet. Tell them that Blackhole Design is asking for permission in its window, and call the tool again when they say that they answered.";
const ENDED = "This chat has ended.";
const REFUSED = "The person did not allow this. Do not try again. Ask them what they want to do.";

const PICTURES = randomUUID();
const READING = ["editor_context", "editor_look", "editor_find_commands"];

export const INSTRUCTIONS = [
  "These tools read and see the design that is open in Blackhole Design, a design editor on this computer.",
  "Call app_status first. It opens the app when it is closed, and says which design is in front, what the person selected and which area they marked.",
  "The person allows this chat in the app's own window. When a tool says that it waits for the person, tell them and stop.",
].join("\n");

export type Question = { message: string; detail: string };
export type Ask = (question: Question, signal: AbortSignal, isSettled: () => boolean) => Promise<boolean>;

export class Grant {
  private readonly designs = new Set<string>();
  private allowed = false;

  constructor(
    readonly agent: AgentId,
    readonly folder: string | undefined,
  ) {}

  get isGiven() {
    return this.allowed || (this.folder !== undefined && chatApps()[this.agent]?.folders.includes(this.folder) === true);
  }

  give(design: string | undefined) {
    this.allowed = true;
    if (this.folder !== undefined) rememberFolder(this.agent, this.folder);
    if (design !== undefined) this.designs.add(design);
  }

  gave(design: string) {
    return this.designs.has(design);
  }

  covers({ key, path, blank }: Pick<OpenDocument, "key" | "path" | "blank">) {
    return blank || this.designs.has(key) || (path !== null && isWithin(this.folder, path));
  }
}

const orWaiting = <T>(work: Promise<T>, signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    const late = () => reject(new Error(WAITING));
    if (signal.aborted) late();
    signal.addEventListener("abort", late, { once: true });
    work.then(resolve, reject);
  });

export class OutsideSession {
  private readonly ended = new AbortController();
  private asking: Promise<void> | undefined;
  private refused = new Set<string>();
  private turn: EditTurn | undefined;

  constructor(
    readonly grant: Grant,
    private readonly bridge: EditorBridge,
    private readonly ask: Ask,
  ) {}

  end() {
    this.ended.abort();
    this.turn?.stop();
  }

  async permit(signal: AbortSignal) {
    if (!this.grant.isGiven) await this.request("", signal);
  }

  async permitDesign(signal: AbortSignal) {
    for (let design = this.unallowed(); design; design = this.unallowed()) await this.request(design.key, signal);
    return this.editing();
  }

  private unallowed() {
    const design = documentInFront(this.bridge.state);
    return design && !this.grant.covers(design) ? design : undefined;
  }

  private async request(subject: string, signal: AbortSignal) {
    if (!this.refused.has(subject)) {
      this.asking ??= this.question(subject).finally(() => {
        this.asking = undefined;
      });
      await orWaiting(this.asking, signal);
      if (this.ended.signal.aborted) throw new Error(ENDED);
    }
    if (this.refused.has(subject)) throw new Error(REFUSED);
  }

  private async question(subject: string) {
    const design = documentInFront(this.bridge.state);
    const name = AGENT_NAMES[this.grant.agent];
    const { folder } = this.grant;
    const files = folder === undefined ? "" : ` and the design files in ${folder}`;
    const question = subject
      ? { message: `${name} wants to use “${design?.name}”.`, detail: "It can then read this design, and see it as a picture." }
      : {
          message: `${name} wants to use Blackhole Design.`,
          detail:
            design && !design.blank
              ? `It can then read the open design “${design.name}”${files}.`
              : `No design is open now. It can then read designs that you allow${files}.`,
        };
    const isSettled = () => (subject ? this.grant.gave(subject) : this.grant.isGiven);
    const allowed = await this.ask(question, this.ended.signal, isSettled);
    if (isSettled()) return;
    if (allowed) this.grant.give(design?.blank ? undefined : design?.key);
    else if (!this.ended.signal.aborted) this.refused.add(subject);
  }

  private editing() {
    this.turn ??= new EditTurn(
      randomUUID(),
      this.bridge,
      new Map(),
      undefined,
      documentInFront(this.bridge.state),
      false,
      async (png) => {
        const file = `${randomUUID()}.png`;
        await saveFile(PICTURES, file, png);
        return file;
      },
      (document: EditorDocument) => this.grant.covers(document),
    );
    return this.turn;
  }
}

const statusTool = (bridge: EditorBridge, session: OutsideSession | undefined): Tool => ({
  name: "app_status",
  description:
    "Start here. Shows which designs are open and may be used, which one is in front, what the person selected and the area they marked, and the folder this chat works in. Opens Blackhole Design when it is closed.",
  inputSchema: { type: "object", properties: {} },
  run: async () => {
    if (!session) throw new Error("No chat is connected.");
    const documents = await bridge.documents();
    const front = documentInFront(bridge.state);
    const usable = documents.filter((document) => session.grant.covers(document));
    const seen = front && session.grant.covers(front) ? front : undefined;
    const status = {
      folder: session.grant.folder ?? null,
      designs: usable.map(({ key, name, path, dirty }) => ({ id: key, name, path, unsaved: dirty, inFront: key === front?.key })),
      otherDesigns: documents.length - usable.length,
      ...(seen && { page: seen.page, selected: seen.selected, markedArea: bridge.state.area }),
      ...(front && !seen && { note: "A design that you may not use yet is in front. editor_context asks the person for it." }),
      ...(!front && { note: documents.length ? "The start page is in front." : "No design is open." }),
    };
    return [{ type: "text", text: JSON.stringify(status) }];
  },
});

export function outsideTools(bridge: EditorBridge, session?: OutsideSession, turn?: EditTurn): Tool[] {
  const reading = editorTools(bridge, turn).filter(({ name }) => READING.includes(name));
  return [statusTool(bridge, session), ...reading].map((tool) => ({ ...tool, annotations: { readOnlyHint: true, openWorldHint: false } }));
}
