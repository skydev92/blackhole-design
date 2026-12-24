import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { AgentModel, AgentState, FailureReason } from "@shared/agent";
import { app } from "electron";
import { TOKEN_VARIABLE, type ToolEndpoint } from "../tools/server";
import { findAgent, type Launch, onJsonLines, readOutput, startAgent, stopAgent, workspace } from "./launch";
import { type AgentRunner, type Emit, INSTRUCTIONS, type RunnerTurn, untilStopLimit } from "./runner";

const EDITOR_SERVER = "blackhole_design_editor";
const FEATURES_OFF = [
  "shell_tool",
  "unified_exec",
  "computer_use",
  "browser_use",
  "browser_use_external",
  "in_app_browser",
  "apps",
  "plugins",
  "remote_plugin",
  "skill_mcp_dependency_install",
  "multi_agent",
  "hooks",
];

type CodexItem = {
  id: string;
  type: string;
  text?: string;
  tool?: string;
  arguments?: unknown;
  status?: string;
  savedPath?: string;
};

type TurnError = { message: string; codexErrorInfo: unknown };

type Notification = {
  threadId?: string;
  turnId?: string;
  itemId?: string;
  delta?: string;
  item?: CodexItem;
  turn?: { id: string; status: string; error: TurnError | null };
};

type ActiveTurn = { emit: Emit; finish: () => void; turnId?: string };

class CodexError extends Error {
  constructor(
    message: string,
    readonly reason: FailureReason,
  ) {
    super(message);
  }
}

function failureReason(info: unknown): FailureReason {
  if (info === "unauthorized") return "signed-out";
  if (typeof info === "string" && /LimitExceeded$|BudgetExceeded$/.test(info)) return "usage-limit";
  if (info && typeof info === "object" && /ConnectionFailed|StreamDisconnected|TooManyFailedAttempts/.test(Object.keys(info).join()))
    return "offline";
  return "other";
}

class CodexServer {
  private nextId = 1;
  private readonly waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private readonly turns = new Map<string, ActiveTurn>();
  private readonly toolPaths = new Map<string, string>();
  closed = false;

  constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly toolsUrl: string,
    private readonly onEnd: () => void,
  ) {
    child.stderr.resume();
    child.stdin.on("error", () => undefined);
    child.on("error", () => this.end());
    child.on("close", () => this.end());
    onJsonLines(child, (message) => this.receive(message));
  }

  static start(launch: Launch, tools: ToolEndpoint, onEnd: () => void) {
    const off = FEATURES_OFF.flatMap((feature) => ["--disable", feature]);
    const args = ["app-server", ...off, "-c", 'web_search="disabled"', "-c", "notify=[]"];
    return new CodexServer(startAgent(launch, args, { [TOKEN_VARIABLE]: tools.token }), tools.url, onEnd);
  }

  async initialize() {
    await this.request("initialize", { clientInfo: { name: "blackhole_design", title: "Blackhole Design", version: app.getVersion() } });
    this.write({ method: "initialized" });
  }

  request<T>(method: string, params: unknown, onResult?: (result: T) => void): Promise<T> {
    if (this.closed) return Promise.reject(new CodexError("Codex stopped.", "other"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const succeed = (value: unknown) => {
        onResult?.(value as T);
        resolve(value as T);
      };
      this.waiting.set(id, { resolve: succeed, reject });
      this.write({ id, method, params });
    });
  }

  private async toolServers(path: string) {
    const { config } = await this.request<{ config: { mcp_servers?: object } }>("config/read", { cwd: workspace() });
    const others = Object.keys(config.mcp_servers ?? {}).map((name) => [name, { enabled: false }]);
    const editor = { url: new URL(path, this.toolsUrl).href, bearer_token_env_var: TOKEN_VARIABLE, default_tools_approval_mode: "approve" };
    return { ...Object.fromEntries(others), [EDITOR_SERVER]: editor };
  }

  async openThread(sessionId: string | undefined) {
    if (sessionId && this.toolPaths.has(sessionId)) return sessionId;
    const toolPath = `/codex/${randomUUID()}`;
    const options = {
      cwd: workspace(),
      sandbox: "read-only",
      approvalPolicy: "never",
      developerInstructions: INSTRUCTIONS,
      config: { mcp_servers: await this.toolServers(toolPath) },
    };
    const { thread } = sessionId
      ? await this.request<{ thread: { id: string } }>("thread/resume", { threadId: sessionId, ...options }).catch((error: Error) => {
          if (!/no rollout found|thread not found/i.test(error.message)) throw error;
          throw new CodexError("Codex no longer has this conversation.", "session-lost");
        })
      : await this.request<{ thread: { id: string } }>("thread/start", options);
    this.toolPaths.set(thread.id, toolPath);
    return thread.id;
  }

  async runTurn(threadId: string, turn: RunnerTurn, emit: Emit, signal: AbortSignal) {
    if (this.turns.has(threadId)) throw new CodexError("This conversation is already waiting for a reply.", "other");
    if (signal.aborted) return emit({ type: "end", outcome: "stopped" });
    const active: ActiveTurn = { emit, finish: () => undefined };
    const finished = new Promise<void>((resolve) => {
      active.finish = resolve;
    });
    this.turns.set(threadId, active);
    turn.bindTools(this.toolPaths.get(threadId) ?? "");
    const input = [
      { type: "text", text: turn.input.text, text_elements: [] },
      ...turn.input.images.map((path) => ({ type: "localImage", path })),
    ];
    try {
      const started = await this.request<{ turn: { id: string } }>(
        "turn/start",
        { threadId, model: turn.model, input },
        ({ turn: { id } }) => {
          active.turnId = id;
          emit({ type: "session", sessionId: threadId });
        },
      );
      const interrupt = () => void this.request("turn/interrupt", { threadId, turnId: started.turn.id }).catch(() => undefined);
      if (signal.aborted) interrupt();
      else signal.addEventListener("abort", interrupt, { once: true });
      await finished;
      signal.removeEventListener("abort", interrupt);
    } finally {
      if (this.turns.get(threadId) === active) this.turns.delete(threadId);
    }
  }

  stop() {
    stopAgent(this.child);
  }

  abandon(emit: Emit, shared: boolean) {
    for (const [threadId, active] of this.turns) {
      if (active.emit !== emit) continue;
      this.turns.delete(threadId);
      this.toolPaths.delete(threadId);
    }
    if (shared) return;
    this.stop();
    this.end();
  }

  private write(message: object) {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private receive(message: Record<string, unknown>) {
    const id = message.id as number | undefined;
    if (id !== undefined && message.method === undefined) {
      const pending = this.waiting.get(id);
      this.waiting.delete(id);
      const error = message.error as { message: string } | undefined;
      if (error) pending?.reject(new CodexError(error.message, "other"));
      else pending?.resolve(message.result);
    } else if (id !== undefined) {
      this.write({ id, error: { code: -32601, message: "Not available in Blackhole Design." } });
    } else {
      this.notify(message.method as string, (message.params ?? {}) as Notification);
    }
  }

  private notify(method: string, params: Notification) {
    const active = params.threadId ? this.turns.get(params.threadId) : undefined;
    if (!active?.turnId || active.turnId !== (params.turnId ?? params.turn?.id)) return;
    if (method === "item/agentMessage/delta" && params.itemId) {
      active.emit({ type: "delta", messageId: params.itemId, text: params.delta ?? "" });
    } else if ((method === "item/started" || method === "item/completed") && params.item) {
      this.item(params.item, method === "item/completed", active.emit);
    } else if (method === "turn/completed" && params.turn) {
      const { status, error } = params.turn;
      if (status === "failed") {
        const reason = failureReason(error?.codexErrorInfo);
        active.emit({ type: "end", outcome: "failed", reason, message: error?.message ?? "Codex could not finish the reply." });
      } else active.emit({ type: "end", outcome: status === "interrupted" ? "stopped" : "completed" });
      active.finish();
    }
  }

  private item(item: CodexItem, completed: boolean, emit: Emit) {
    if (item.type === "agentMessage" && completed) emit({ type: "message", messageId: item.id, text: item.text ?? "" });
    if (item.type === "mcpToolCall" || item.type === "imageGeneration") {
      const status = !completed ? "running" : item.status === "completed" ? "done" : "failed";
      emit({ type: "step", stepId: item.id, tool: item.tool ?? "create_image", input: item.arguments ?? {}, status });
    }
    if (item.type === "imageGeneration" && completed && item.savedPath) emit({ type: "image", imageId: item.id, path: item.savedPath });
  }

  private end() {
    if (this.closed) return;
    this.closed = true;
    this.onEnd();
    for (const { reject } of this.waiting.values()) reject(new CodexError("Codex stopped.", "other"));
    this.waiting.clear();
    for (const { emit, finish } of this.turns.values()) {
      emit({ type: "end", outcome: "failed", reason: "other", message: "Codex stopped before it finished the reply." });
      finish();
    }
  }
}

export class CodexRunner implements AgentRunner {
  private server: Promise<CodexServer> | undefined;
  private process: CodexServer | undefined;
  private replies = 0;
  private probing: Promise<AgentState> | undefined;

  constructor(private readonly tools: Promise<ToolEndpoint>) {}

  probe() {
    this.probing ??= this.readState().finally(() => {
      this.probing = undefined;
    });
    return this.probing;
  }

  private async readState(): Promise<AgentState> {
    const launch = await findAgent("codex");
    if (!launch) return { kind: "missing" };
    try {
      const version = /\d[\w.-]*/.exec(await readOutput(launch, ["--version"]))?.[0] ?? "";
      const server = await this.connect();
      const { account, requiresOpenaiAuth } = await server.request<{ account: unknown; requiresOpenaiAuth: boolean }>("account/read", {});
      if (!account && requiresOpenaiAuth) {
        if (this.replies === 0) this.dispose();
        return { kind: "signed-out", version };
      }
      const { data } = await server.request<{ data: { model: string; displayName: string; isDefault: boolean; hidden: boolean }[] }>(
        "model/list",
        {},
      );
      const shown = data.filter(({ hidden }) => !hidden);
      const start = shown.find(({ isDefault }) => isDefault) ?? shown[0];
      const models: AgentModel[] = shown.map((model) => ({ id: model.model, label: model.displayName, isDefault: model === start }));
      return { kind: "ready", version, models };
    } catch (error) {
      return { kind: "broken", message: (error as Error).message };
    }
  }

  async run(turn: RunnerTurn, emit: Emit, signal: AbortSignal) {
    this.replies += 1;
    await untilStopLimit(this.reply(turn, emit, signal), signal, () => {
      emit({ type: "end", outcome: "stopped" });
      this.process?.abandon(emit, this.replies > 1);
    });
    this.replies -= 1;
  }

  private async reply(turn: RunnerTurn, emit: Emit, signal: AbortSignal) {
    try {
      const server = await this.connect();
      const threadId = await server.openThread(turn.sessionId);
      await server.runTurn(threadId, turn, emit, signal);
      if (signal.aborted && this.replies === 1) this.retire();
    } catch (error) {
      const reason = error instanceof CodexError ? error.reason : "other";
      emit({ type: "end", outcome: "failed", reason, message: (error as Error).message });
    }
  }

  private retire() {
    const { process } = this;
    this.server = undefined;
    void Promise.resolve(this.probing).then(() => process?.stop());
  }

  dispose() {
    this.process?.stop();
    this.server = undefined;
  }

  private connect() {
    if (this.server) return this.server;
    const server: Promise<CodexServer> = this.start(() => {
      if (this.server === server) this.server = undefined;
    });
    this.server = server;
    return server;
  }

  private async start(forget: () => void) {
    try {
      const launch = await findAgent("codex");
      if (!launch) throw new CodexError("Codex is not installed.", "other");
      const server = CodexServer.start(launch, await this.tools, forget);
      this.process = server;
      await server.initialize();
      return server;
    } catch (error) {
      forget();
      this.process?.stop();
      throw error;
    }
  }
}
