import type { BrowserWindow } from "electron";
import { nativeTheme } from "electron";
import type { EditorBridge } from "./editor/bridge";
import { settings } from "./settings";

const colors = () =>
  nativeTheme.shouldUseDarkColors ? { panel: "#181818", symbols: "#a8a8a8" } : { panel: "#f9f9f7", symbols: "#5a5a57" };

export const windowColors = () => {
  const { panel, symbols } = colors();
  return { backgroundColor: panel, titleBarOverlay: process.platform !== "darwin" && { color: panel, symbolColor: symbols, height: 39 } };
};

export function applyTheme() {
  nativeTheme.themeSource = settings().theme;
}

export function matchEditorTheme(bridge: EditorBridge) {
  if (!bridge.running) return;
  const value = nativeTheme.shouldUseDarkColors ? "dark" : "light";
  bridge
    .run("prefs.set", { path: "interface.appearanceMode", value })
    .catch((error) => console.error("The editor theme did not change.", error));
}

export function followTheme(window: BrowserWindow, bridge: EditorBridge) {
  const update = () => {
    const { backgroundColor, titleBarOverlay } = windowColors();
    window.setBackgroundColor(backgroundColor);
    if (titleBarOverlay) window.setTitleBarOverlay(titleBarOverlay);
    matchEditorTheme(bridge);
  };
  nativeTheme.on("updated", update);
  window.on("closed", () => nativeTheme.off("updated", update));
}
