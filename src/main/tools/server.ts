import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { app } from "electron";

export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

export type Tool = {
  name: string;
  description: string;
  inputSchema: object;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint: boolean };
  run(input: Record<string, unknown>): Promise<ToolContent[]>;
};

export type ToolCall = { id: string; tool: string; input: unknown; status: "running" | "done" | "failed" };

export type ToolEndpoint = {
  url: string;
  token: string;
  names: (path: string) => string[];
  watch: (path: string, listener: (call: ToolCall) => void) => void;
};

type Request = { id?: number | string; method: string; params?: Record<string, unknown> };

export const TOKEN_VARIABLE = "EDITOR_TOKEN";

const PROTOCOL = "2025-06-18";
const MAX_REQUEST_BYTES = 1024 * 1024;

export async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw new Error("The request is too large.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function reply(response: ServerResponse, status: number, body?: object) {
  const json = Buffer.from(body ? JSON.stringify(body) : "");
  response.writeHead(status, { "content-type": "application/json", "content-length": json.length }).end(json);
}

export const newToken = () => randomBytes(32).toString("hex");

export function carries(request: IncomingMessage, token: string) {
  const expected = Buffer.from(`Bearer ${token}`);
  const given = Buffer.from(request.headers.authorization ?? "");
  return !request.headers.origin && given.length === expected.length && timingSafeEqual(given, expected);
}

export async function listen(handle: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(handle);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  return { server, port: (server.address() as AddressInfo).port };
}

const inexact = (value: unknown): boolean =>
  typeof value === "number"
    ? Math.abs(value) > Number.MAX_SAFE_INTEGER
    : typeof value === "object" && value !== null && Object.values(value).some(inexact);

export async function callTool(tools: Tool[], params: { name?: unknown; arguments?: unknown }) {
  const tool = tools.find(({ name }) => name === params.name);
  if (!tool) return { isError: true, content: [{ type: "text", text: "There is no such tool." }] };
  try {
    if (inexact(params.arguments)) throw new Error("A number here is too large to be read exactly. Give a long layer id as text.");
    return { content: await tool.run((params.arguments ?? {}) as Record<string, unknown>) };
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: (error as Error).message }] };
  }
}

async function answer(tools: Tool[], { method, params = {} }: Request, report: (call: ToolCall) => void = () => undefined) {
  if (method === "initialize")
    return {
      protocolVersion: params.protocolVersion ?? PROTOCOL,
      capabilities: { tools: {} },
      serverInfo: { name: "blackhole-design", version: app.getVersion() },
    };
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) };
  if (method === "tools/call") {
    const call = { id: randomUUID(), tool: String(params.name), input: params.arguments ?? {} };
    report({ ...call, status: "running" });
    const result = await callTool(tools, params);
    report({ ...call, status: "isError" in result ? "failed" : "done" });
    return result;
  }
  return undefined;
}

export async function startToolServer(toolsFor: (path: string) => Tool[]): Promise<ToolEndpoint> {
  const token = newToken();
  const listeners = new Map<string, (call: ToolCall) => void>();
  const { port } = await listen(async (request, response) => {
    if (!carries(request, token)) return reply(response, 401);
    if (request.method !== "POST") return reply(response, 405);
    const path = request.url ?? "/";
    const tools = toolsFor(path);
    try {
      const message = (await readJson(request)) as Request;
      if (message.id === undefined) return reply(response, 202);
      const result = await answer(tools, message, listeners.get(path));
      const outcome = result ? { result } : { error: { code: -32601, message: "Method not found" } };
      reply(response, 200, { jsonrpc: "2.0", id: message.id, ...outcome });
    } catch {
      reply(response, 400);
    }
  });
  return {
    url: `http://127.0.0.1:${port}/`,
    token,
    names: (path) => toolsFor(path).map(({ name }) => name),
    watch: (path, listener) => listeners.set(path, listener),
  };
}
