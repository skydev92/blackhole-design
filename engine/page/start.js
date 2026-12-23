import { followArea, setArea } from "./area.js";
import { asStored, upright } from "./upright.js";

document.documentElement.dataset.started = "";

const DECODED_SIDE = 2048;

async function encode({ area, width, height, pixels }) {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), width, height), 0, 0);
  const png = await canvas.convertToBlob({ type: "image/png" });
  return { area: [...area], width, height, png: new Uint8Array(await png.arrayBuffer()) };
}

async function decode(bytes) {
  const image = new Image();
  const type = /^\s*(<\?xml|<!--|<svg)/i.test(new TextDecoder().decode(bytes.subarray(0, 256))) ? "image/svg+xml" : "";
  image.src = URL.createObjectURL(new Blob([bytes], { type }));
  try {
    await image.decode();
    const [wide, tall] = [image.naturalWidth || 1024, image.naturalHeight || 1024];
    const scale = Math.min(1, DECODED_SIDE / Math.max(wide, tall));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(wide * scale)), Math.max(1, Math.round(tall * scale)));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

async function call(method, params, bytes) {
  if (method === "decode") return { result: await decode(params.asStored ? asStored(bytes) : bytes) };
  if (method === "upright") return { result: await upright(bytes) };
  if (method === "setArea") return { result: setArea(params) ?? null };
  const { result, error, state } = await window.editorCall(method, JSON.stringify(params), bytes ?? new Uint8Array());
  const { document: open, home } = JSON.parse(state);
  const document = home ? null : open;
  if (error !== undefined) return { error, document, home };
  if (typeof result === "string") return { result: JSON.parse(result), document, home };
  return { result: result && (await encode(result)), document, home };
}

let published = "";

window.editorStateChanged = (json) => {
  const latest = JSON.parse(json);
  const { view, covered, drawing, working, typing, board, floating, ...state } = latest;
  followArea(latest);
  const next = JSON.stringify(state);
  if (next !== published) window.editorHost.publishState(state);
  published = next;
};

try {
  const { default: init } = await import("./figcraft-web.js");
  await init({ module_or_path: "./figcraft-web_bg.wasm" });
  window.editorHost.serve(call);
} catch (error) {
  console.error(error);
  document.getElementById("figcraft_canvas")?.remove();
}
