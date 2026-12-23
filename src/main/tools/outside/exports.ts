type Kind = { command: string; params?: object; endings?: string[]; layers?: "ids" | "id" | "node"; help?: string };

const picture = (format: string, endings = [format]): Kind => ({ command: "file.export", params: { format }, endings, layers: "ids" });
const motion = (format: string): Kind => ({ command: "motion.export", params: { format }, endings: [format], layers: "node" });
const variables = (format: string, ending = format): Kind => ({ command: "variable.export", params: { format }, endings: [ending] });

export const EXPORTS: Record<string, Kind> = {
  png: picture("png"),
  jpg: picture("jpg", ["jpg", "jpeg"]),
  webp: picture("webp"),
  svg: picture("svg"),
  pdf: picture("pdf"),
  "android-vector": picture("xml"),
  csv: { ...picture("csv"), help: "a table on a board" },
  fig: { command: "file.export", params: { format: "fig" }, endings: ["fig"], help: "the whole design" },
  figjam: { command: "file.export", params: { format: "jam" }, endings: ["jam"], help: "the whole board" },
  "frames-pdf": { command: "file.exportFramesPdf", endings: ["pdf"], help: "every frame of the page as one PDF page" },
  "prototype-html": { command: "file.exportPrototypeHtml", endings: ["html"], help: "the prototype as a web page" },
  markdown: { command: "file.exportMarkdown", endings: ["md"], layers: "id", help: "a document layer" },
  "original-image": {
    command: "file.exportImage",
    endings: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "avif", "heic"],
    layers: "ids",
    help: "the picture of an image layer as it was added",
  },
  "motion-gif": { ...motion("gif"), help: "options.fps from 1 to 50" },
  "motion-svg": motion("svg"),
  "motion-css": motion("css"),
  "motion-json": motion("json"),
  "variables-json": variables("json"),
  "variables-css": variables("css"),
  "variables-tailwind": variables("tailwind", "css"),
  "variables-tokens": variables("dtcg", "json"),
  "variables-dart": variables("dart"),
  "variables-uno": variables("uno", "cs"),
  "code-connect": { command: "codeConnect.export", endings: ["json"] },
  shortcuts: { command: "pref.shortcutsExport", endings: ["json"], help: "the person's keyboard shortcuts" },
  "layers-folder": {
    command: "file.exportLayers",
    layers: "ids",
    help: "every layer by its own export settings, options.layout: flat|ios|android|flutter",
  },
  "assets-folder": { command: "file.exportAssets", layers: "ids", help: "the pictures and vectors in the layers" },
  "uno-folder": { command: "inspect.exportUno", layers: "id", help: "Uno Platform code with its pictures" },
};

const CHOSEN_HERE = ["path", "dir", "data", "zip", "format", "ids", "id", "node"];

const LAYER_ID = /^(figcraft:\/\/node\/)?(.*:)?\d+$/;

export function readExport(format: string, options: unknown, layers: unknown) {
  const kind = Object.hasOwn(EXPORTS, format) ? EXPORTS[format] : undefined;
  if (!kind) throw new Error(`There is no format ${JSON.stringify(format)}. Use ${Object.keys(EXPORTS).join(", ")}.`);
  const given = { ...(options as object | undefined) };
  const own = Object.keys(given).find((name) => CHOSEN_HERE.includes(name));
  if (own) throw new Error(`Leave \`${own}\` out of \`options\`. Use \`path\`, \`format\` and \`layers\` of design_export.`);
  if (layers !== undefined && !kind.layers) throw new Error(`${format} exports the whole page or design, so leave \`layers\` out.`);
  const ids = Array.isArray(layers) ? layers : [layers];
  const unknown = layers === undefined ? undefined : ids.find((id) => !LAYER_ID.test(String(id).trim()));
  if (unknown !== undefined)
    throw new Error(`\`layers\` needs the ids of layers, not ${JSON.stringify(unknown)}. editor_context lists them.`);
  const chosen = layers === undefined || !kind.layers ? {} : { [kind.layers]: kind.layers === "ids" ? ids : ids[0] };
  return { ...kind, params: { ...given, ...chosen, ...kind.params } };
}

export const EXPORT_HELP = Object.entries(EXPORTS)
  .map(([format, { endings, help }]) => `${format} (${endings ? `.${endings[0]}` : "a folder"}${help ? `, ${help}` : ""})`)
  .join(", ");
