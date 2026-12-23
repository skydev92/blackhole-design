import { homedir } from "node:os";
import { extname, join, relative, resolve } from "node:path";
import { isInside, isNetworkPath, realPath } from "../../files/disk";
import { ProjectFolder } from "../project-tools";
import type { Grant } from "./session";

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const PICTURES = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

const THREAD = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

const createdByCodex = () => join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "generated_images");

export async function readPicture({ agent, folder }: Grant, given: string, thread: unknown) {
  if (!PICTURES.has(extname(given).toLowerCase())) throw new Error("`image` needs the path of a PNG, JPEG, WebP or GIF file.");
  const created = agent === "codex" && THREAD.test(String(thread)) ? realPath(join(createdByCodex(), String(thread))) : undefined;
  const path = resolve(folder ?? "/", given);
  if (isNetworkPath(path)) throw new Error("Pictures from another computer cannot be used. Copy the picture into the project folder.");
  const file = realPath(path);
  const root = [folder, created].find((root) => root !== undefined && realPath(root) === root && isInside(root, file));
  if (!root)
    throw new Error(
      folder
        ? `That picture is outside ${folder}, the folder that this chat may use. Copy it into that folder.`
        : "This chat has no project folder, so it cannot use pictures from this computer. Ask the person to start it in a folder.",
    );
  return new ProjectFolder(root).read(relative(root, file), MAX_IMAGE_BYTES);
}
