import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import type { AgentInput, AgentModel, AgentState, FailureReason } from "@shared/agent";
import { TOKEN_VARIABLE, type ToolEndpoint } from "../tools/server";
import { findAgent, onJsonLines, readOutput, startAgent, stopAgent } from "./launch";
import { type AgentRunner, type Emit, INSTRUCTIONS, type RunnerTurn, untilStopLimit } from "./runner";

const MODELS: AgentModel[] = [
  { id: "opus", label: "Claude Opus", isDefault: false },
  { id: "sonnet", label: "Claude Sonnet", isDefault: true },
  { id: "haiku", label: "Claude Haiku", isDefault: false },
];

const MEDIA_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

type ContentBlock = { type: string; id?: string; name?: string; input?: unknown; text?: string; tool_use_id?: string; is_error?: boolean };

type ClaudeMessage = {
  type: string;
  event?: { type: string; message?: { id: string }; index?: number; delta?: { type: string; text?: string } };
  message?: { id?: string; model?: string; content: ContentBlock[] | string };
  is_error?: boolean;
  result?: string;
  errors?: string[];
  parent_tool_use_id?: string | null;
};

function failureReason(message: string): FailureReason {
  if (/log ?in|authenticat|oauth|credential|api key/i.test(message)) return "signed-out";
  if (/limit/i.test(message)) return "usage-limit";
  if (/network|connect|ENOTFOUND|ECONN|fetch failed/i.test(message)) return "offline";
  if (/No conversation found/i.test(message)) return "session-lost";
  return "other";
}

async function content(input: AgentInput) {
  const file = async (path: string, type: "image" | "document", mediaType: string) => ({
    type,
    source: { type: "base64", media_type: mediaType, data: await readFile(path, "base64") },
  });
  return [
    ...(await Promise.all(input.images.map((path) => file(path, "image", MEDIA_TYPES[extname(path).toLowerCase()] ?? "image/png")))),
    ...(await Promise.all(input.documents.map((path) => file(path, "document", "application/pdf")))),
    { type: "text", text: input.text },
  ];
}

class ClaudeSession {
  private emit: Emit | undefined;
  private finish: (() => void) | undefined;
  private messageId = "";
  private accepted = false;
  private replied = false;
  private readonly streamed = new Set<string>();
  private stopping = false;
  private stderr = "";
  private readonly steps = new Map<string, { tool: string; input: unknown }>();
  closed = false;

  constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly id: string,
    readonly model: string,
    readonly toolPath: string,
  ) {
    child.stdin.on("error", () => undefined);
    child.stderr.on("data", (chunk) => {
      this.stderr = `${this.stderr}${chunk}`.slice(-2000);
    });
    child.on("error", (error) => this.end(error.message));
    child.on("close", () => this.end(this.stderr.trim()));
    onJsonLines(child, (message) => this.receive(message as ClaudeMessage));
  }

  private get busy() {
    return this.emit !== undefined;
  }

  async run(input: AgentInput, emit: Emit, signal: AbortSignal) {
    this.emit = emit;
    this.stopping = false;
    this.accepted = false;
    this.replied = false;
    this.streamed.clear();
    const finished = new Promise<void>((resolve) => {
      this.finish = resolve;
    });
    const interrupt = () => {
      this.stopping = true;
      this.write({ type: "control_request", request_id: randomUUID(), request: { subtype: "interrupt" } });
    };
    try {
      const blocks = await content(input);
      if (signal.aborted) this.settle({ type: "end", outcome: "stopped" });
      else if (!this.closed) {
        this.write({ type: "user", message: { role: "user", content: blocks } });
        signal.addEventListener("abort", interrupt, { once: true });
      }
    } catch (error) {
      this.fail((error as Error).message);
    }
    await finished;
    signal.removeEventListener("abort", interrupt);
  }

  stop() {
    stopAgent(this.child);
  }

  abandon() {
    this.stopping = true;
    this.stop();
    this.end("");
  }

  private write(message: object) {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private receive(message: ClaudeMessage) {
    if (!this.emit || message.parent_tool_use_id) return;
    const answered =
      message.type === "stream_event" ||
      (message.type === "assistant" && message.message?.model !== "<synthetic>") ||
      (message.type === "result" && !message.is_error);
    if (answered && !this.accepted) {
      this.accepted = true;
      this.emit({ type: "session", sessionId: this.id });
    }
    if (message.type === "stream_event") this.stream(message.event);
    else if (message.type === "assistant") this.assistant(message.message);
    else if (message.type === "user") this.toolResults(message.message?.content);
    else if (message.type === "result") this.result(message);
  }

  private stream(event: ClaudeMessage["event"]) {
    if (event?.type === "message_start") this.messageId = event.message?.id ?? randomUUID();
    if (event?.type === "content_block_delta" && event.delta?.type === "text_delta") {
      this.replied = true;
      this.streamed.add(this.messageId);
      this.emit?.({ type: "delta", messageId: `${this.messageId}-${event.index}`, text: event.delta.text ?? "" });
    }
  }

  private assistant(message: ClaudeMessage["message"]) {
    if (!message || message.model === "<synthetic>" || typeof message.content === "string") return;
    for (const block of message.content) {
      if (block.type === "text" && block.text && !this.streamed.has(message.id ?? "")) {
        this.replied = true;
        this.emit?.({ type: "message", messageId: randomUUID(), text: block.text });
      }
      if (block.type !== "tool_use" || !block.id) continue;
      const step = { tool: (block.name ?? "").replace(/^mcp__[^_]+__/, ""), input: block.input };
      this.steps.set(block.id, step);
      this.emit?.({ type: "step", stepId: block.id, ...step, status: "running" });
    }
  }

  private toolResults(blocks: ContentBlock[] | string | undefined) {
    if (!Array.isArray(blocks)) return;
    for (const block of blocks) {
      const step = block.tool_use_id ? this.steps.get(block.tool_use_id) : undefined;
      if (!step || !block.tool_use_id) continue;
      this.steps.delete(block.tool_use_id);
      this.emit?.({ type: "step", stepId: block.tool_use_id, ...step, status: block.is_error ? "failed" : "done" });
    }
  }

  private result(message: ClaudeMessage) {
    if (this.stopping) {
      this.closed = true;
      this.stop();
      this.settle({ type: "end", outcome: "stopped" });
    } else if (message.is_error) this.fail(message.result || message.errors?.join(" ") || "Claude could not finish the reply.");
    else {
      if (!this.replied && message.result) this.emit?.({ type: "message", messageId: randomUUID(), text: message.result });
      this.settle({ type: "end", outcome: "completed" });
    }
  }

  private fail(message: string) {
    this.settle({ type: "end", outcome: "failed", reason: failureReason(message), message });
  }

  private settle(event: Parameters<Emit>[0]) {
    const { emit, finish } = this;
    this.emit = undefined;
    this.finish = undefined;
    this.steps.clear();
    emit?.(event);
    finish?.();
  }

  private end(detail: string) {
    if (this.closed) return;
    this.closed = true;
    if (!this.busy) return;
    if (this.stopping) this.settle({ type: "end", outcome: "stopped" });
    else this.fail(detail || "Claude stopped before it finished the reply.");
  }
}

export class ClaudeRunner implements AgentRunner {
  private readonly sessions = new Map<string, ClaudeSession>();
  private readonly reserved = new Set<string>();

  constructor(private readonly tools: Promise<ToolEndpoint>) {}

  async probe(): Promise<AgentState> {
    const launch = await findAgent("claude");
    if (!launch) return { kind: "missing" };
    try {
      const [version, status] = await Promise.all([
        readOutput(launch, ["--version"]),
        readOutput(launch, ["auth", "status"]).catch((error: { stdout?: string }) => error.stdout ?? ""),
      ]);
      const number = /\d[\w.-]*/.exec(version)?.[0] ?? "";
      const auth = JSON.parse(status) as { loggedIn: boolean; loginExpiresAt?: string | null };
      const expired = auth.loginExpiresAt ? Date.parse(auth.loginExpiresAt) < Date.now() : false;
      return auth.loggedIn && !expired ? { kind: "ready", version: number, models: MODELS } : { kind: "signed-out", version: number };
    } catch (error) {
      return { kind: "broken", message: (error as Error).message };
    }
  }

  async run(turn: RunnerTurn, emit: Emit, signal: AbortSignal) {
    const sessionId = turn.sessionId ?? randomUUID();
    if (this.reserved.has(sessionId))
      return emit({ type: "end", outcome: "failed", reason: "other", message: "This conversation is already waiting for a reply." });
    this.reserved.add(sessionId);
    await untilStopLimit(this.reply(sessionId, turn, emit, signal), signal, () => {
      emit({ type: "end", outcome: "stopped" });
      this.sessions.get(sessionId)?.abandon();
    });
    this.reserved.delete(sessionId);
  }

  private async reply(sessionId: string, turn: RunnerTurn, emit: Emit, signal: AbortSignal) {
    try {
      const session = await this.open(sessionId, turn, signal);
      turn.bindTools(session.toolPath);
      await session.run(turn.input, emit, signal);
    } catch (error) {
      if (signal.aborted) emit({ type: "end", outcome: "stopped" });
      else emit({ type: "end", outcome: "failed", reason: "other", message: (error as Error).message });
    }
  }

  dispose() {
    for (const session of this.sessions.values()) session.stop();
    this.sessions.clear();
  }

  private async open(sessionId: string, turn: RunnerTurn, signal: AbortSignal) {
    const model = turn.model ?? "sonnet";
    const current = this.sessions.get(sessionId);
    if (current && !current.closed && current.model === model) return current;
    for (const [id, session] of this.sessions) {
      if (id !== sessionId && this.reserved.has(id)) continue;
      session.stop();
      this.sessions.delete(id);
    }
    const launch = await findAgent("claude");
    if (!launch) throw new Error("Claude Code is not installed.");
    const tools = await this.tools;
    if (signal.aborted) throw new Error("The reply was stopped.");
    const toolPath = `/claude/${randomUUID()}`;
    const child = startAgent(
      launch,
      [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--include-partial-messages",
        "--verbose",
        "--restricted",
        "--tools",
        "",
        "--setting-sources",
        "",
        "--disable-slash-commands",
        "--strict-mcp-config",
        "--mcp-config",
        JSON.stringify({
          mcpServers: {
            editor: { type: "http", url: new URL(toolPath, tools.url).href, headers: { Authorization: `Bearer \${${TOKEN_VARIABLE}}` } },
          },
        }),
        "--allowedTools",
        "mcp__editor__*",
        "--system-prompt",
        INSTRUCTIONS,
        "--model",
        model,
        ...(turn.sessionId ? ["--resume", sessionId] : ["--session-id", sessionId]),
      ],
      { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", [TOKEN_VARIABLE]: tools.token },
    );
    const session = new ClaudeSession(child, sessionId, model, toolPath);
    this.sessions.set(sessionId, session);
    return session;
  }
}
