import { createHash, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { CHAT_APP_IDS, type ChatAppId } from "@shared/agent";
import type { EditorDocument } from "@shared/editor";
import type { OutsideResult, OutsideState } from "@shared/outside";
import { app, type BrowserWindow, ipcMain } from "electron";
import type { EditorBridge } from "../../editor/bridge";
import type { Desk } from "../desk";
import { moved } from "../edit-turn";
import { callTool, carries, listen, newToken, readJson, reply } from "../server";
import { type Access, chatApps, NEW_ACCESS, outsideDir, rememberStopped, saveChatApps, workFolder, writePrivate } from "./access";
import { install } from "./install";
import { Questions } from "./questions";
import { type Done, Grant, OutsideSession } from "./session";
import { INSTRUCTIONS, needsOf, outsideTools } from "./tools";

type Call = {
  session: string;
  folder: string;
  end?: boolean;
  tools?: unknown;
  wait?: number;
  name?: unknown;
  arguments?: object;
  thread?: unknown;
};

const LOOK_AGAIN = 50;
const LONGEST_WAIT = 45_000;
const MOST_RESULTS = 5;
const UPDATED = "Blackhole Design was updated since this chat started. Ask the person to start a new chat, so that you get the new tools.";
const OPENING = "Blackhole Design is still opening, or it asks the person about recovered work. Call the tool again in a moment.";

const DISCONNECTED = "The person disconnected this chat app from Blackhole Design.";

const failed = (text: string) => ({ isError: true, content: [{ type: "text", text }] });

function readCall(value: unknown): Call {
  const call = value as Partial<Call> | null;
  if (typeof call?.session !== "string" || typeof call.folder !== "string") throw new Error("This is not a call.");
  return call as Call;
}

export type ChatAppAccess = ReturnType<typeof serveOutside>;

export function serveOutside(
  window: BrowserWindow,
  bridge: EditorBridge,
  desk: Desk,
  isReady: () => boolean,
  publish: (state: OutsideState) => void,
) {
  const definitions = outsideTools(bridge).map(({ run: _run, ...definition }) => definition);
  const digest = createHash("sha256")
    .update(JSON.stringify([INSTRUCTIONS, definitions]))
    .digest("hex");
  const connection = join(outsideDir(), "connection.json");
  const sessions = new Map<string, OutsideSession>();
  const ended = new Set<string>();
  const grants = new Map<string, Grant>();
  const tokens = new Map<ChatAppId, string>();
  let entry: { server: Server; port: number } | undefined;
  let results: OutsideResult[] = [];

  const state = (): OutsideState => ({
    questions: questions.list,
    work: [...sessions.values()].flatMap((session) => session.work ?? []),
    results,
  });
  const onChange = () => window.isDestroyed() || publish(state());
  const questions = new Questions(() => {
    if (!window.isDestroyed()) window.flashFrame(questions.list.length > 0 && !window.isFocused());
    onChange();
  });
  const around = {
    bridge,
    desk,
    questions,
    onChange,
    onResult: (agent: ChatAppId, { edits, notes }: Done) => {
      const done = [...notes, ...edits.map((edit) => ({ edit }))].map((result) => ({ id: randomUUID(), agent, ...result }));
      results = [...done, ...results].slice(0, MOST_RESULTS);
      onChange();
    },
    onRenamed: (design: string, before: number, { name, revision }: Pick<EditorDocument, "name" | "revision">) => {
      results = results.map((result) =>
        "edit" in result && result.edit.documentKey === design
          ? { ...result, edit: moved(result.edit, before, { name, revision }) }
          : result,
      );
      onChange();
    },
  };

  const sessionOf = (agent: ChatAppId, { session: id, folder: given }: Call) => {
    const key = `${agent} ${id}`;
    const known = sessions.get(key);
    if (known) return known;
    const folder = workFolder(given);
    const grant = (folder && grants.get(`${agent} ${folder}`)) || new Grant(agent, folder);
    if (folder) grants.set(`${agent} ${folder}`, grant);
    const session = new OutsideSession(id, grant, around);
    if (chatApps()[agent]?.stopped.includes(id)) session.stop();
    sessions.set(key, session);
    return session;
  };

  const leave = (key: string) => {
    sessions.get(key)?.end();
    sessions.delete(key);
  };

  const run = async (agent: ChatAppId, call: Call, closed: AbortSignal) => {
    if (call.tools !== digest) return failed(UPDATED);
    if (ended.has(`${agent} ${call.session}`)) return failed(DISCONNECTED);
    const session = sessionOf(agent, call);
    const signal = AbortSignal.any([closed, AbortSignal.timeout(Math.min(Number(call.wait) || 0, LONGEST_WAIT))]);
    while (!isReady()) {
      if (signal.aborted) return failed(OPENING);
      await delay(LOOK_AGAIN);
    }
    if (closed.aborted || sessions.get(`${agent} ${call.session}`) !== session) return failed(DISCONNECTED);
    const { grant } = session;
    try {
      if (call.name === "app_status") {
        return await session.look(signal, () => callTool(outsideTools(bridge, grant), call));
      }
      const needs = needsOf(String(call.name), { ...call.arguments });
      return await session.use(needs, signal, (current) => callTool(outsideTools(bridge, grant, current, call.thread), call));
    } catch (error) {
      return failed((error as Error).message);
    }
  };

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const [agent, token] = [...tokens].find(([, token]) => carries(request, token)) ?? [];
    if (!agent || !token) return reply(response, 401);
    if (request.method !== "POST") return reply(response, 405);
    const closed = new AbortController();
    response.on("close", () => closed.abort());
    try {
      const call = readCall(await readJson(request));
      if (tokens.get(agent) !== token) return reply(response, 401);
      if (call.end) {
        ended.add(`${agent} ${call.session}`);
        rememberStopped(agent, call.session, false);
        leave(`${agent} ${call.session}`);
      }
      const result = call.end ? {} : await run(agent, call, closed.signal);
      if (tokens.get(agent) !== token) return reply(response, 401);
      reply(response, 200, result);
    } catch {
      reply(response, 400);
    }
  };

  const close = () => {
    rmSync(connection, { force: true });
    entry?.server.close();
    entry?.server.closeAllConnections();
    entry = undefined;
    tokens.clear();
    for (const key of sessions.keys()) leave(key);
  };

  const follow = async () => {
    const known = CHAT_APP_IDS.filter((id) => chatApps()[id]);
    for (const id of CHAT_APP_IDS.filter((id) => !known.includes(id))) {
      tokens.delete(id);
      for (const [key, session] of sessions) if (session.grant.agent === id) leave(key);
      for (const [place, grant] of grants) if (grant.agent === id) grants.delete(place);
    }
    if (!known.length) return close();
    install({ digest, instructions: INSTRUCTIONS, tools: definitions });
    entry ??= await listen(handle);
    for (const id of known) if (!tokens.has(id)) tokens.set(id, newToken());
    writePrivate(connection, { port: entry.port, tokens: Object.fromEntries(tokens) });
  };

  let following = follow().catch((error: Error) => console.error("Other chat apps cannot connect.", error));
  const change = (apps: ReturnType<typeof chatApps>) => {
    saveChatApps(apps);
    following = following.catch(() => undefined).then(follow);
    return following;
  };
  const sessionWith = (id: string) => [...sessions.values()].find((session) => session.id === id);
  ipcMain.handle("outside:get-state", state);
  ipcMain.on("outside:answer", (_event, id: string, allowed: boolean) => questions.answer(id, allowed === true));
  const remember = (session: OutsideSession, isStopped: boolean) => rememberStopped(session.grant.agent, session.chat, isStopped);
  ipcMain.on("outside:stop", (_event, id: string) => {
    const session = sessionWith(id);
    if (!session) return;
    session.stop();
    remember(session, true);
  });
  ipcMain.on("outside:resume", (_event, id: string) => {
    const session = sessionWith(id);
    if (!session) return;
    session.resume();
    remember(session, false);
  });
  ipcMain.on("outside:dismiss", (_event, id: string) => {
    sessionWith(id)?.hide();
    results = results.filter((result) => result.id !== id);
    onChange();
  });
  app.on("will-quit", close);

  return {
    set: (id: ChatAppId, given: Partial<Access>) => {
      const changed = change({ ...chatApps(), [id]: { ...NEW_ACCESS, ...chatApps()[id], ...given } });
      if (given.asks === false) questions.allow(id);
      return changed;
    },
    remove: (id: ChatAppId) => {
      const { [id]: _removed, ...others } = chatApps();
      return change(others);
    },
  };
}
