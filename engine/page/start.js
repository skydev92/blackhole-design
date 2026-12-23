import { showAsk } from "./ask.js";

document.documentElement.dataset.started = "";

async function encode({ area, width, height, pixels }) {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), width, height), 0, 0);
  const png = await canvas.convertToBlob({ type: "image/png" });
  return { area: [...area], width, height, png: new Uint8Array(await png.arrayBuffer()) };
}

async function call(method, params, bytes) {
  const { result, error, state } = await window.editorCall(method, JSON.stringify(params), bytes ?? new Uint8Array());
  const { document } = JSON.parse(state);
  if (error !== undefined) return { error, document };
  if (typeof result === "string") return { result: JSON.parse(result), document };
  return { result: result && (await encode(result)), document };
}

window.editorStateChanged = (json) => {
  const state = JSON.parse(json);
  window.editorHost.publishState(state);
  showAsk(state);
};

try {
  const { default: init } = await import("./photocraft-web.js");
  await init({ module_or_path: "./photocraft-web_bg.wasm" });
  window.editorHost.serve(call);
} catch (error) {
  console.error(error);
  document.getElementById("photocraft_canvas")?.remove();
}
