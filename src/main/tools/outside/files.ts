import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { forEditor, isInside, isLink, isNetworkPath, isSame, realPath, stampOf } from "../../files/disk";
import { endJob, type JobFiles, type Stamp, startJob } from "../../files/jobs";
import { isHidden, isWithin } from "./access";

const READABLE = new Set(
  ["figcraft fig jam xd json svg csv md", "png jpg jpeg webp gif bmp tif tiff heic heif avif ico", "ttf otf ttc otc"].flatMap((kinds) =>
    kinds.split(" ").map((kind) => `.${kind}`),
  ),
);

const PICTURES: [endings: string[], start: RegExp][] = [
  [["png"], /^\x89PNG/],
  [["jpg", "jpeg"], /^\xff\xd8\xff/],
  [["gif"], /^GIF8/],
  [["webp"], /^RIFF.{4}WEBP/s],
  [["bmp"], /^BM/],
  [["tif", "tiff"], /^(II\*\0|MM\0\*)/],
  [["avif"], /^.{4}ftypavi[fs]/s],
  [["heic", "heif"], /^.{4}ftyp(hei|hev|mif|msf)/s],
];
const NAMED = PICTURES.flatMap(([endings]) => endings);

const OTHER_COMPUTER = "Files on another computer cannot be used. Use a folder on this computer.";

const GONE = "The file of this design is gone or hidden. Give a `path` inside the folder of this chat.";

const MOST_FILES = 5000;

function listOf(folder: string) {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function checkEnding(file: string, bytes: Uint8Array) {
  const ending = extname(file).slice(1).toLowerCase();
  const start = Buffer.from(bytes.subarray(0, 16)).toString("latin1");
  const right = PICTURES.find(([, pattern]) => pattern.test(start))?.[0];
  if (right && NAMED.includes(ending) && !right.includes(ending))
    throw new Error(`This picture is a ${right[0]} file. Give a path that ends in .${right[0]}.`);
}

function filesIn(folder: string) {
  const found = new Map<string, Stamp>();
  const folders = [folder];
  for (const place of folders) {
    for (const entry of listOf(place).filter(({ name }) => !name.startsWith("."))) {
      const file = join(place, entry.name);
      const stamp = entry.isFile() ? stampOf(file) : null;
      if (stamp) found.set(file, stamp);
      if (entry.isDirectory()) folders.push(file);
      if (found.size + folders.length > MOST_FILES) throw new Error("This folder has too many files. Choose a new folder.");
    }
  }
  return found;
}

export type Agree = (subject: string, question: { message: string; detail: string }) => Promise<void>;

export class CallFiles implements JobFiles {
  readonly id = randomUUID();
  private readonly targets = new Map<string, Stamp | null>();
  private place: { folder: string; found: Map<string, Stamp> } | undefined;

  constructor(
    private readonly folder: string | undefined,
    private readonly made: Map<string, Stamp>,
    private readonly onWritten: (file: string) => void,
  ) {
    startJob(this.id, this);
  }

  end() {
    endJob(this.id);
  }

  pathOf(given: unknown) {
    if (typeof given !== "string" || !given.trim()) throw new Error("`path` needs the path of a file.");
    if (this.folder === undefined)
      throw new Error("This chat has no project folder, so it cannot use files on this computer. Ask the person to start it in a folder.");
    const path = resolve(this.folder, given);
    if (isNetworkPath(path)) throw new Error(OTHER_COMPUTER);
    return path;
  }

  readable(given: unknown) {
    const path = this.pathOf(given);
    this.reads(path);
    return forEditor(path);
  }

  finds(path: string) {
    if (isNetworkPath(path)) throw new Error(OTHER_COMPUTER);
    const file = realPath(path);
    if (this.targets.has(file) || isWithin(this.folder, path)) return file;
    throw new Error(`“${basename(path)}” is outside the folder that this chat may use, or it is hidden.`);
  }

  reads(path: string) {
    const file = this.finds(path);
    if (!READABLE.has(extname(file).toLowerCase())) throw new Error("Only design, picture and font files can be read.");
    return file;
  }

  writes(path: string, bytes: Uint8Array) {
    const file = realPath(path);
    checkEnding(file, bytes);
    if (isNetworkPath(path) || isLink(resolve(path)))
      throw new Error(`“${basename(path)}” is a link to another place, so it was not replaced.`);
    const agreed = this.targets.get(file);
    if (agreed !== undefined) return { file, expected: agreed };
    if (!this.place || !isInside(this.place.folder, file) || !isWithin(this.folder, path))
      throw new Error("A chat saves with design_save and exports with design_export.");
    const now = stampOf(file);
    const expected = this.place.found.get(file) ?? null;
    if (now && !isSame(now, expected)) throw new Error(`“${basename(file)}” appeared or changed meanwhile, so it was not replaced.`);
    return { file, expected };
  }

  wrote(file: string) {
    const stamp = stampOf(file);
    if (!stamp) return;
    if (this.targets.has(file)) this.targets.set(file, stamp);
    this.place?.found.set(file, stamp);
    this.made.set(file, stamp);
    this.onWritten(file);
  }

  private isForeign(file: string, now: Stamp | null) {
    return now !== null && !isSame(now, this.made.get(file));
  }

  async mayWrite(path: string, agree: Agree, name: string, own?: string | null) {
    if (path !== own && !isWithin(this.folder, path))
      throw new Error("Choose a path inside the folder that this chat works in, without hidden parts.");
    const isOutside = !isWithin(this.folder, path);
    if (isOutside && (isHidden(path) || isHidden(realPath(path)))) throw new Error(GONE);
    if (isLink(path)) throw new Error("This path is a link to another place. Choose another name.");
    const file = realPath(path);
    for (;;) {
      const now = stampOf(file);
      if (isOutside && !now) throw new Error(GONE);
      if (this.isForeign(file, now))
        await agree(`replace ${file} ${now}`, {
          message: `${name} wants to replace the file “${basename(file)}”.`,
          detail: "The file as it is now is lost.",
        });
      if (!isSame(stampOf(file), now)) continue;
      this.targets.set(file, now);
      return;
    }
  }

  async mayFill(path: string, agree: Agree, name: string) {
    if (!isWithin(this.folder, path)) throw new Error("Choose a folder inside the one that this chat works in, without hidden parts.");
    const folder = realPath(path);
    for (;;) {
      const found = filesIn(folder);
      const foreign = [...found].filter(([file, now]) => this.isForeign(file, now));
      const seen = foreign.map(([file, now]) => `${file} ${now}`).join("\n");
      if (foreign.length)
        await agree(`fill ${folder} ${seen}`, {
          message: `${name} wants to export into the folder “${basename(folder)}”, which has files already.`,
          detail: "Files with the same name as an exported one are replaced.",
        });
      if (String([...filesIn(folder)]) !== String([...found])) continue;
      this.place = { folder, found };
      return;
    }
  }
}
