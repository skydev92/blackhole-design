import { constants } from "node:fs";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { EditorBridge } from "../editor/bridge";
import type { EditTurn } from "./edit-turn";
import type { Tool, ToolContent } from "./server";

const MAX_LOOKUPS = 40;
const MAX_WALKED = 20_000;
const MAX_LISTED = 300;
const MAX_FOLDERS = 120;
const MAX_FOUND = 60;
const MAX_LINES = 400;
const MAX_CHARS = 16_000;
const MAX_LINE_CHARS = 240;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const SEARCH_LIMIT_MS = 5000;
const READ_TOGETHER = 64;

const PICTURES = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const LEFT_OUT = new Set([
  "node_modules",
  "bower_components",
  "vendor",
  "pods",
  "deriveddata",
  "__pycache__",
  "venv",
  "target",
  "dist",
  "build",
  "out",
  "coverage",
  "site-packages",
  "dist-packages",
]);
const SECRET =
  /\.(pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx|tfvars|tfstate(\.backup)?)$|(^|[._-])env(\.(local|prod(uction)?|dev(elopment)?|staging|test|qa))*$|^id_(rsa|dsa|ecdsa|ed25519)|^(credentials|secrets?)(\.|$)|(credentials?|access[-_]?keys?|client[-_]?secret|service[-_]?account).*\.(json|csv|txt|ya?ml|ini|toml)$/i;

const PRIVATE_KEY =
  /-----BEGIN [A-Z ]*PRIVATE KEY|^PuTTY-User-Key-File|AGE-SECRET-KEY-1|aws_?secret_?access_?key["']?\s*[:=]\s*["']?[\w/+]{40}/i;
const OUTSIDE = "Only files inside the project folder can be read.";
const MISSING = "There is no such file in the project.";
const PRIVATE = "That file is hidden or private, so it cannot be read.";

const isPrivate = (content: string) => PRIVATE_KEY.test(content) || (content.includes('"kty"') && /"[dk]"\s*:/.test(content));
const isLeftOut = (name: string) => name.startsWith(".") || LEFT_OUT.has(name.toLowerCase()) || SECRET.test(name);

const text = (value: string): ToolContent[] => [{ type: "text", text: value }];
const written = (path: string) => path.split(sep).join("/");
const wordsOf = (value: unknown) =>
  String(value ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

export class ProjectFolder {
  private lookups = 0;
  private walked: Promise<{ files: string[]; whole: boolean }> | undefined;

  constructor(private readonly root: string) {}

  count() {
    this.lookups += 1;
    if (this.lookups > MAX_LOOKUPS) throw new Error("You have looked at the project enough for this reply. Work with what you know.");
  }

  async files(match: unknown) {
    this.walked ??= this.walk();
    const { files, whole } = await this.walked;
    const words = wordsOf(match);
    return { files: files.filter((file) => words.every((word) => file.toLowerCase().includes(word))), whole };
  }

  async read(file: string, limit: number) {
    return this.load(await this.locate(file), limit);
  }

  readListed(file: string, limit: number) {
    return this.load(join(this.root, file), limit);
  }

  private async load(path: string, limit: number) {
    const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0)).catch(() => {
      throw new Error(MISSING);
    });
    try {
      const details = await handle.stat();
      if (!details.isFile()) throw new Error("That is a folder. List it with project_files.");
      if (details.size > limit) throw new Error("That file is too large to read.");
      const now = await stat(path).catch(() => undefined);
      if ((await realpath(path).catch(() => "")) !== path || now?.ino !== details.ino || now.dev !== details.dev) throw new Error(OUTSIDE);
      const bytes = await handle.readFile();
      if (isPrivate(bytes.toString("latin1"))) throw new Error(PRIVATE);
      return bytes;
    } finally {
      await handle.close();
    }
  }

  private async locate(file: string) {
    const parts = file.split(sep === "/" ? "/" : /[\\/]/).filter((part) => part && part !== ".");
    if (!parts.length || isAbsolute(file) || parts.includes("..") || (sep !== "/" && file.includes(":"))) throw new Error(OUTSIDE);
    if (parts.some(isLeftOut)) throw new Error(PRIVATE);
    const root = await this.realRoot();
    let path = root;
    for (const part of parts) {
      path = join(path, part);
      const details = await lstat(path).catch(() => {
        throw new Error(MISSING);
      });
      if (details.isSymbolicLink()) throw new Error(OUTSIDE);
    }
    const found = await realpath(path).catch(() => {
      throw new Error(MISSING);
    });
    const inside = relative(root, found).split(sep);
    if (inside.includes("..") || isAbsolute(relative(root, found))) throw new Error(OUTSIDE);
    if (inside.some(isLeftOut)) throw new Error(PRIVATE);
    return found;
  }

  private async realRoot() {
    if ((await realpath(this.root).catch(() => undefined)) !== this.root)
      throw new Error("The project folder is no longer there. Ask the person to choose it again.");
    return this.root;
  }

  private async walk() {
    const root = await this.realRoot();
    const files: string[] = [];
    const folders = [root];
    let whole = true;
    for (const folder of folders) {
      const entries = await readdir(folder, { withFileTypes: true }).catch(() => {
        if (folder === root) throw new Error("The project folder cannot be opened. Ask the person to check it or to choose another.");
        whole = false;
        return [];
      });
      if ((await realpath(folder).catch(() => "")) !== folder) continue;
      for (const entry of entries) {
        if (isLeftOut(entry.name)) continue;
        if (entry.isDirectory()) folders.push(join(folder, entry.name));
        else if (entry.isFile()) files.push(written(relative(root, join(folder, entry.name))));
        if (files.length >= MAX_WALKED || folders.length >= MAX_WALKED) return { files, whole: false };
      }
    }
    return { files, whole };
  }
}

function byFolder(files: string[]) {
  const counts = new Map<string, number>();
  for (const file of files) {
    const folder = dirname(file).split("/").slice(0, 3).join("/");
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  return [...counts].sort(([, a], [, b]) => b - a);
}

function fitting(lines: string[], most: number) {
  let room = MAX_CHARS;
  const shown = lines.slice(0, most).filter((line) => {
    room -= line.length + 1;
    return room >= 0;
  });
  const cut =
    shown.length < lines.length ? `\n(${lines.length - shown.length} more are not shown. Use \`match\` to see fewer at once.)` : "";
  return shown.join("\n") + cut;
}

export function projectTools(bridge: EditorBridge, turn: EditTurn | undefined, project: ProjectFolder | undefined): Tool[] {
  const folder = () => {
    if (!turn) throw new Error("No reply is in progress.");
    turn.checkOpen();
    if (!project)
      throw new Error("The person has not chosen a project folder. They can choose one with the folder button under the message box.");
    project.count();
    return project;
  };

  const tools: Tool[] = [
    {
      name: "project_files",
      description:
        "List the files of the person's project folder. `match` keeps the files whose path contains all of its words, such as 'components .tsx' or 'logo'. A long list comes back as folders with the number of files in each.",
      inputSchema: { type: "object", properties: { match: { type: "string" } } },
      run: async ({ match }) => {
        const { files, whole } = await folder().files(match);
        const part = whole
          ? ""
          : "\n(Only a part of the project could be listed. A file that is missing here can still be read by its path.)";
        if (!files.length) return text(`No file matches.${part}`);
        if (files.length <= MAX_LISTED) return text(fitting(files.sort(), MAX_LISTED) + part);
        const folders = byFolder(files).map(([name, count]) => `${name}/ (${count})`);
        return text(`${files.length} files. Use \`match\` to see the names.\n${fitting(folders, MAX_FOLDERS)}${part}`);
      },
    },
    {
      name: "project_search",
      description:
        "Find text in the files of the person's project folder, such as a colour, a component name or a label. Capital letters do not matter. `match` limits it to files whose path contains all of its words. You get the file, the line number and the line.",
      inputSchema: { type: "object", properties: { text: { type: "string" }, match: { type: "string" } }, required: ["text"] },
      run: async ({ text: wanted, match }) => {
        const needle = String(wanted ?? "").toLowerCase();
        if (!needle.trim()) throw new Error("`text` needs the words to find.");
        const from = folder();
        const late = delay(SEARCH_LIMIT_MS, undefined, { ref: false });
        const walked = await Promise.race([from.files(match), late]);
        if (!walked) throw new Error("The project folder answers too slowly to search now. Read a file by its name, or try again.");
        const { files, whole } = walked;
        const found: string[] = [];
        let complete = whole;
        const linesIn = async (file: string) => {
          if (PICTURES.has(extname(file).toLowerCase())) return [];
          const bytes = await from.readListed(file, MAX_TEXT_BYTES).catch(() => undefined);
          if (!bytes || bytes.includes(0)) return [];
          const matches: string[] = [];
          for (const [index, line] of bytes.toString("utf8").split("\n").entries()) {
            const start = line.toLowerCase().indexOf(needle);
            if (start < 0) continue;
            const shown = line.slice(Math.max(0, start - MAX_LINE_CHARS / 2)).trim();
            matches.push(`${file}:${index + 1}: ${shown.slice(0, MAX_LINE_CHARS)}`);
            if (matches.length >= MAX_FOUND) break;
          }
          return matches;
        };
        for (let at = 0; at < files.length; at += READ_TOGETHER) {
          turn?.checkOpen();
          const matches: string[][] = [];
          const reading = files.slice(at, at + READ_TOGETHER).map(async (file, place) => {
            matches[place] = await linesIn(file);
          });
          const inTime = await Promise.race([Promise.all(reading).then(() => true), late]);
          found.push(...matches.flat());
          if (!inTime || found.length >= MAX_FOUND) {
            complete = false;
            break;
          }
        }
        complete &&= found.length < MAX_FOUND;
        const note = complete ? "" : "\n(There may be more. Use `match` to look in fewer files.)";
        return text((found.slice(0, MAX_FOUND).join("\n") || "Nothing was found.") + note);
      },
    },
    {
      name: "project_read",
      description: `Read one file of the person's project folder. A text file comes back ${MAX_LINES} lines at a time, starting at line \`from\`. A PNG, JPEG, WebP or GIF comes back as a picture, and you can then place it in the design with editor_place_image, with \`project:/\` and this path as \`image\`.`,
      inputSchema: { type: "object", properties: { file: { type: "string" }, from: { type: "integer" } }, required: ["file"] },
      run: async ({ file, from }) => {
        const name = String(file ?? "");
        const isPicture = PICTURES.has(extname(name).toLowerCase());
        const bytes = await folder().read(name, isPicture ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES);
        if (isPicture) {
          const png = await bridge.decode(bytes);
          turn?.checkOpen();
          turn?.addImage(`project:/${name}`, bytes);
          return [{ type: "image", data: Buffer.from(png).toString("base64"), mimeType: "image/png" }, ...text(`project:/${name}`)];
        }
        if (bytes.includes(0)) throw new Error("That is not a text file.");
        const lines = bytes.toString("utf8").split("\n");
        const start = Math.min(Math.max(1, Math.trunc(Number(from)) || 1), lines.length);
        const shown: string[] = [];
        let room = MAX_CHARS;
        for (const line of lines.slice(start - 1, start - 1 + MAX_LINES)) {
          if (shown.length && line.length > room) break;
          shown.push(line.slice(0, room));
          room -= line.length + 1;
          if (room <= 0) break;
        }
        const last = start - 1 + shown.length;
        const cut =
          shown[0] !== lines[start - 1] ? ` Line ${start} is longer than this and is cut. Find a part of it with project_search.` : "";
        const more = last < lines.length ? ` Read on with \`from\` ${last + 1}.` : "";
        return text(`${name}, lines ${start} to ${last} of ${lines.length}.${cut}${more}\n${shown.join("\n")}`);
      },
    },
  ];
  return tools.map((tool) => ({
    ...tool,
    run: async (input) => {
      const result = await tool.run(input);
      turn?.checkOpen();
      return result;
    },
  }));
}

export async function projectOf(path: string) {
  await readdir(path);
  return { path: await realpath(path), name: basename(path) || path };
}
