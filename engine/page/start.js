document.documentElement.dataset.started = "";

try {
  const { default: init } = await import("./figcraft-web.js");
  await init({ module_or_path: "./figcraft-web_bg.wasm" });
  window.editorHost.serve(async () => ({ error: "The editor does not take commands yet." }));
} catch (error) {
  console.error(error);
  document.getElementById("figcraft_canvas")?.remove();
}
