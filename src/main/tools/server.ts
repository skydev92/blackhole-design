import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { app } from "electron";

export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

export type Tool = {
  name: string;
  description: string;
  inputSchema: object;
  run(input: Record<string, unknown>): Promise<ToolContent[]>;
};

export type ToolEndpoint = { url: string; token: string };

type Request = { id?: number | string; method: string; params?: Record<string, unknown> };

export const TOKEN_VARIABLE = "EDITOR_TOKEN";

const PROTOCOL = "2025-06-18";
const MAX_REQUEST_BYTES = 1024 * 1024;

async function readRequest(request: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw new Error("The request is too large.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function reply(response: ServerResponse, status: number, body?: object) {
  response.writeHead(status, body && { "content-type": "application/json" }).end(body && JSON.stringify(body));
}

const inexact = (value: unknown): boolean =>
  typeof value === "number"
    ? Math.abs(value) > Number.MAX_SAFE_INTEGER
    : typeof value === "object" && value !== null && Object.values(value).some(inexact);

async function callTool(tools: Tool[], params: Record<string, unknown>) {
  const tool = tools.find(({ name }) => name === params.name);
  if (!tool) return { isError: true, content: [{ type: "text", text: "There is no such tool." }] };
  try {
    if (inexact(params.arguments)) throw new Error("A number here is too large to be read exactly. Give a long layer id as text.");
    return { content: await tool.run((params.arguments ?? {}) as Record<string, unknown>) };
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: (error as Error).message }] };
  }
}

async function answer(tools: Tool[], { method, params = {} }: Request) {
  if (method === "initialize")
    return {
      protocolVersion: params.protocolVersion ?? PROTOCOL,
      capabilities: { tools: {} },
      serverInfo: { name: "blackhole-design", version: app.getVersion() },
    };
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) };
  if (method === "tools/call") return callTool(tools, params);
  return undefined;
}

export async function startToolServer(toolsFor: (path: string) => Tool[]): Promise<ToolEndpoint> {
  const token = randomBytes(32).toString("hex");
  const expected = Buffer.from(`Bearer ${token}`);
  const allowed = (request: IncomingMessage) => {
    const given = Buffer.from(request.headers.authorization ?? "");
    return !request.headers.origin && given.length === expected.length && timingSafeEqual(given, expected);
  };

  const server = createServer(async (request, response) => {
    if (!allowed(request)) return reply(response, 401);
    if (request.method !== "POST") return reply(response, 405);
    const tools = toolsFor(request.url ?? "/");
    try {
      const message = await readRequest(request);
      if (message.id === undefined) return reply(response, 202);
      const result = await answer(tools, message);
      const outcome = result ? { result } : { error: { code: -32601, message: "Method not found" } };
      reply(response, 200, { jsonrpc: "2.0", id: message.id, ...outcome });
    } catch {
      reply(response, 400);
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, token };
}
