import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { chat } from "./chat/state";
import { followEditor } from "./editor-state";
import { followOutside } from "./outside-state";
import "./styles/app.css";

const [layout, preferences] = await Promise.all([window.shell.getLayout(), window.shell.getPreferences()]);

const dark = window.matchMedia("(prefers-color-scheme: dark)");
const showTheme = () => {
  document.documentElement.dataset.theme = dark.matches ? "dark" : "light";
};
dark.addEventListener("change", showTheme);
showTheme();

void chat.init();
void followEditor();
void followOutside();

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App initialLayout={layout} initialPreferences={preferences} />
  </StrictMode>,
);
