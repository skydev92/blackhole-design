import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { app, type Session } from "electron";

export const EDITOR_ORIGIN = "photocraft://app";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

const POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data:",
  "worker-src 'self' blob:",
].join("; ");

export const engineDir = () => (app.isPackaged ? join(process.resourcesPath, "engine") : join(app.getAppPath(), "engine", "dist"));

export function serveEngine(session: Session) {
  const root = engineDir();
  session.setCodeCachePath(join(app.getPath("userData"), "editor-code-cache"));
  session.protocol.handle("photocraft", async (request) => {
    const { host, pathname } = new URL(request.url);
    const path = normalize(join(root, pathname === "/" ? "index.html" : decodeURIComponent(pathname)));
    const type = TYPES[extname(path)];
    if (host !== "app" || !type || !path.startsWith(root + sep)) return new Response("Not found", { status: 404 });
    try {
      return new Response(new Uint8Array(await readFile(path)), {
        headers: { "content-type": type, "content-security-policy": POLICY, "x-content-type-options": "nosniff" },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}
