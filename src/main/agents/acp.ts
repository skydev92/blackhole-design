import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { extname } from "node:path";
import { AGENTS, type AgentId, type AgentInput, type AgentModel, type AgentState, type FailureReason } from "@shared/agent";
import { app } from "electron";
import { settings, updateSettings } from "../settings";
import type { ToolCall, ToolEndpoint } from "../tools/server";
import { findAgent, type Launch, notSupported, onJsonLines, readVersion, startAgent, stopGroup, workspace } from "./launch";
import { type AgentRunner, type Emit, MEDIA_TYPES, type RunnerTurn, untilStopLimit } from "./runner";

export const EDITOR_SERVER = "blackhole_editor";

const PROTOCOL = 1;
const START_LIMIT_MS = 45_000;

type Choice = { value: string; name: string };

export type SessionOption = { id: string; currentValue: string; options: (Choice | { options: Choice[] })[] };

export type AcpAgent = {
  id: AgentId;
  args: string[];
  env: () => NodeJS.ProcessEnv;
  startModel: (models: string[], current: string) => string | undefined;
  isLocked?: (options: SessionOption[]) => boolean;
  lock?: (startFolder: string, tools: string[]) => Promise<void>;
  sharesFolder?: boolean;
  sharesModel?: boolean;
  isSignedIn?: (launch: Launch) => Promise<boolean>;
  failureText?: RegExp;
};

type Initialized = { agentCapabilities?: { sessionCapabilities?: { delete?: object } } };

type Opened = { sessionId: string; configOptions?: SessionOption[] };

type Update = { sessionUpdate: string; messageId?: string; content?: { type: string; text?: string } };

type Request = { id?: number | string; method: string; params?: Record<string, unknown> };

type Answer = { id: number; result?: unknown; error?: { code: number; message: string; data?: unknown } };

class AcpError extends Error {
  constructor(
    message: string,
    readonly reason: FailureReason,
  ) {
    super(message);
  }
}

function errorOf({ code, message, data }: NonNullable<Answer["error"]>, name: string) {
  const text = `${message} ${JSON.stringify(data ?? "")}`;
  if (/session\b.*\bnot found|invalid session/i.test(text)) return new AcpError(`${name} no longer has this conversation.`, "session-lost");
  const reason = (): FailureReason => {
    if (/\b(limits?|quotas?|payments?|credits?|billing|upgrade)\b/i.test(text)) return "usage-limit";
    if (code === -32000 || /\b(unauthori[sz]ed|log ?in|sign ?in|authenticat\w*|api key)\b/i.test(text)) return "signed-out";
    if (/\bnetwork\b|\bconnect(ion)?\b|ENOTFOUND|ECONN|fetch failed/i.test(text)) return "offline";
    return "other";
  };
  return new AcpError(message.replace(/^(Internal )?error: /i, ""), reason());
}

async function promptOf({ text, images }: AgentInput) {
  const pictures = images.map(async (path) => ({
    type: "image",
    mimeType: MEDIA_TYPES[extname(path).toLowerCase()] ?? "image/png",
    data: await readFile(path, "base64"),
  }));
  return [{ type: "text", text: `Design request:\n${text}` }, ...(await Promise.all(pictures))];
}

const modelOption = (options: SessionOption[] = []) => options.find(({ id }) => id === "model");

function refusal(params: Request["params"]) {
  const options = (params?.options ?? []) as { optionId: string; kind: string }[];
  const reject = options.find(({ kind }) => kind === "reject_once");
  return { outcome: reject ? { outcome: "selected", optionId: reject.optionId } : { outcome: "cancelled" } };
}

class AcpTurn {
  failure = "";
  private textId: string | undefined;
  private accepted = false;
  private readonly steps = new Set<string>();

  constructor(
    private readonly sessionId: string,
    private readonly emit: Emit,
    private readonly failureText: RegExp | undefined,
  ) {}

  accept() {
    if (this.accepted) return;
    this.accepted = true;
    this.emit({ type: "session", sessionId: this.sessionId });
  }

  update({ sessionUpdate, messageId, content }: Update) {
    if (sessionUpdate === "agent_thought_chunk") this.accept();
    if (sessionUpdate !== "agent_message_chunk" || content?.type !== "text") return;
    this.accept();
    this.textId ??= randomUUID();
    const next = content.text ?? "";
    const isFailure = this.failureText?.test(next) === true;
    const text = this.failure + (isFailure ? "" : next);
    this.failure = isFailure ? next : "";
    if (text) this.emit({ type: "delta", messageId: messageId ?? this.textId, text });
  }

  step({ id, ...call }: ToolCall) {
    if (call.status === "running") this.steps.add(id);
    if (!this.steps.has(id)) return;
    this.accept();
    this.textId = undefined;
    this.emit({ type: "step", stepId: id, ...call });
  }
}

type Session = { toolPath: string; model: string | undefined; turn?: AcpTurn | undefined };

class AcpProcess {
  private nextId = 1;
  private readonly waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private readonly sessions = new Map<string, Session>();
  private closed = false;
  canForget = false;

  constructor(
    private readonly agent: AcpAgent,
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly tools: ToolEndpoint,
    private readonly onEnd: () => void,
  ) {
    child.stderr.resume();
    child.stdin.on("error", () => undefined);
    child.on("error", () => this.end());
    child.on("close", () => this.stop());
    onJsonLines(child, (message) => this.receive(message as Request | Answer));
  }

  async initialize() {
    const { agentCapabilities } = await this.request<Initialized>("initialize", {
      protocolVersion: PROTOCOL,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "blackhole-design", title: "Blackhole Design", version: app.getVersion() },
    });
    this.canForget = agentCapabilities?.sessionCapabilities?.delete !== undefined;
  }

  async readModels(): Promise<AgentModel[]> {
    const { sessionId, configOptions } = await this.openSession("session/new", { cwd: workspace(), mcpServers: [] });
    if (this.canForget) await this.request("session/delete", { sessionId });
    const option = modelOption(configOptions);
    if (!option) return [];
    const choices = option.options.flatMap((choice) => ("options" in choice ? choice.options : [choice]));
    const start = this.agent.startModel(
      choices.map(({ value }) => value),
      option.currentValue,
    );
    return choices.map(({ value, name }) => ({ id: value, label: name, isDefault: value === start }));
  }

  async reply({ sessionId: known, folder, model, input, bindTools }: RunnerTurn, emit: Emit, signal: AbortSignal) {
    await mkdir(folder, { recursive: true });
    const prompt = await promptOf(input);
    const [sessionId, session] = await this.open(known, folder);
    if (model && model !== session.model) {
      await this.request("session/set_config_option", { sessionId, configId: "model", value: model });
      for (const each of this.agent.sharesModel ? this.sessions.values() : [session]) each.model = model;
    }
    signal.throwIfAborted();
    bindTools(session.toolPath);
    const turn = new AcpTurn(sessionId, emit, this.agent.failureText);
    session.turn = turn;
    const cancel = () => this.write({ method: "session/cancel", params: { sessionId } });
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const { stopReason } = await this.request<{ stopReason: string }>("session/prompt", { sessionId, prompt });
      turn.accept();
      if (turn.failure) throw this.failureOf(turn.failure.trim());
      if (stopReason === "refusal") throw new AcpError(`${AGENTS[this.agent.id].name} refused this request.`, "other");
      emit({ type: "end", outcome: stopReason === "cancelled" ? "stopped" : "completed" });
    } finally {
      signal.removeEventListener("abort", cancel);
      session.turn = undefined;
    }
  }

  stop() {
    stopGroup(this.child);
    this.end();
  }

  private async open(known: string | undefined, folder: string): Promise<[string, Session]> {
    const open = known && this.sessions.get(known);
    if (open) return [known, open];
    const toolPath = `/${this.agent.id}/${randomUUID()}`;
    const { url, token, watch } = this.tools;
    const headers = [{ name: "Authorization", value: `Bearer ${token}` }];
    const cwd = this.agent.sharesFolder ? workspace() : folder;
    const place = { cwd, mcpServers: [{ type: "http", name: EDITOR_SERVER, url: new URL(toolPath, url).href, headers }] };
    const opened = known
      ? await this.openSession("session/load", { sessionId: known, ...place })
      : await this.openSession("session/new", place);
    const sessionId = known ?? opened.sessionId;
    const session: Session = { toolPath, model: modelOption(opened.configOptions)?.currentValue };
    this.sessions.set(sessionId, session);
    watch(toolPath, (call) => session.turn?.step(call));
    return [sessionId, session];
  }

  private async openSession(method: string, params: object) {
    const opened = await this.request<Opened>(method, params);
    if (this.agent.isLocked?.(opened.configOptions ?? []) === false) throw new AcpError(notSupported(this.agent.id), "other");
    return opened;
  }

  private request<T>(method: string, params: object): Promise<T> {
    if (this.closed) return Promise.reject(this.ended());
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.write({ id, method, params });
    });
  }

  private write(message: object) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  private receive(message: Request | Answer) {
    if (!("method" in message)) {
      const pending = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.error) pending?.reject(errorOf(message.error, AGENTS[this.agent.id].name));
      else pending?.resolve(message.result);
    } else if (message.id === undefined) {
      const { sessionId, update } = (message.params ?? {}) as { sessionId?: string; update?: Update };
      if (message.method === "session/update" && update) this.sessions.get(sessionId ?? "")?.turn?.update(update);
    } else if (message.method === "session/request_permission") {
      this.write({ id: message.id, result: refusal(message.params) });
    } else {
      this.write({ id: message.id, error: { code: -32601, message: "Not available in Blackhole Design." } });
    }
  }

  private failureOf(message: string) {
    const { name } = AGENTS[this.agent.id];
    const error = errorOf({ code: 0, message }, name);
    if (error.reason === "usage-limit") error.message += `. Your ${name} plan may have no usage left for this model.`;
    return error;
  }

  private ended() {
    return new AcpError(`${AGENTS[this.agent.id].name} stopped before it was done.`, "other");
  }

  private end() {
    if (this.closed) return;
    this.closed = true;
    this.onEnd();
    for (const { reject } of this.waiting.values()) reject(this.ended());
    this.waiting.clear();
  }
}

const untilAborted = (signal: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

export class AcpRunner implements AgentRunner {
  private starting: Promise<AcpProcess> | undefined;
  private process: AcpProcess | undefined;
  private replies = 0;
  private failed = false;

  constructor(
    private readonly agent: AcpAgent,
    private readonly tools: Promise<ToolEndpoint>,
  ) {}

  async probe(): Promise<AgentState> {
    const { id, isSignedIn } = this.agent;
    const { failed } = this;
    const launch = await this.find();
    if (!launch) return { kind: "missing" };
    try {
      const signedIn = isSignedIn?.(launch).catch(() => true);
      const version = await readVersion(id, launch);
      if ((await signedIn) === false) {
        if (this.replies === 0) this.dispose();
        return { kind: "signed-out", version };
      }
      const process = await (failed ? this.connect() : this.starting);
      if (process?.canForget) await this.saveModels(process).catch(() => undefined);
      return { kind: "ready", version, models: settings().agentModels[id] };
    } catch (error) {
      return { kind: "broken", message: (error as Error).message };
    }
  }

  async prepare(): Promise<AgentState> {
    const failure = this.connect().then(
      () => undefined,
      (error: Error) => error.message,
    );
    const state = await this.probe();
    const message = await failure;
    return state.kind === "ready" && message !== undefined ? { kind: "broken", message } : state;
  }

  async run(turn: RunnerTurn, emit: Emit, signal: AbortSignal) {
    this.replies += 1;
    await untilStopLimit(this.reply(turn, emit, signal), signal, () => {
      emit({ type: "end", outcome: "stopped" });
      this.dispose();
    });
    this.replies -= 1;
  }

  dispose() {
    this.process?.stop();
  }

  private async reply(turn: RunnerTurn, emit: Emit, signal: AbortSignal) {
    try {
      const process = await Promise.race([this.connect(), untilAborted(signal)]);
      await process.reply(turn, emit, signal);
    } catch (error) {
      if (signal.aborted) return emit({ type: "end", outcome: "stopped" });
      const reason = error instanceof AcpError ? error.reason : "other";
      if (reason === "signed-out" && this.replies === 1) this.dispose();
      emit({ type: "end", outcome: "failed", reason, message: (error as Error).message });
    }
  }

  private async find(): Promise<Launch | undefined> {
    const launch = await findAgent(this.agent.id);
    return launch && { ...launch, env: { ...launch.env, ...this.agent.env() } };
  }

  private async saveModels(process: AcpProcess) {
    const models = await process.readModels();
    updateSettings({ agentModels: { ...settings().agentModels, [this.agent.id]: models } });
  }

  private connect() {
    this.starting ??= this.start();
    return this.starting;
  }

  private async start() {
    const { id, args, lock } = this.agent;
    const { name } = AGENTS[id];
    let limit: NodeJS.Timeout | undefined;
    try {
      const launch = await this.find();
      if (!launch) throw new Error(`${name} is not installed.`);
      const tools = await this.tools;
      await lock?.(workspace(), tools.names(`/${id}/`));
      const process = new AcpProcess(this.agent, startAgent(launch, args, {}, true), tools, () => {
        if (this.process !== process) return;
        this.process = undefined;
        this.starting = undefined;
      });
      this.process = process;
      limit = setTimeout(() => process.stop(), START_LIMIT_MS);
      await process.initialize();
      await this.saveModels(process);
      this.failed = false;
      return process;
    } catch (error) {
      this.failed = true;
      this.process?.stop();
      this.starting = undefined;
      throw error;
    } finally {
      clearTimeout(limit);
    }
  }
}
