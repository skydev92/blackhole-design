const GAP = 10;
const button = document.createElement("button");
button.id = "ask_about_selection";
button.type = "button";
button.addEventListener("click", () => window.editorHost.ask());

const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

export function showAsk({ document: open, dialog }) {
  const place = !dialog && open?.selection && open.selectionOnScreen;
  button.hidden = !place;
  if (!place) return;
  const [, , width, height] = open.selection;
  button.innerHTML = "<span>Ask about selection</span><small></small>";
  button.lastChild.textContent = `${width} × ${height}`;
  if (!button.isConnected) document.body.append(button);
  const { area, canvas } = place;
  const above = area[1] - button.offsetHeight - GAP;
  const below = area[3] + GAP;
  const fitsBelow = below + button.offsetHeight + GAP <= canvas[3];
  const top = above >= canvas[1] + GAP ? above : fitsBelow ? below : Math.max(area[1], canvas[1]) + GAP;
  const left = (Math.max(area[0], canvas[0]) + Math.min(area[2], canvas[2]) - button.offsetWidth) / 2;
  button.style.top = `${clamp(top, canvas[1] + GAP, canvas[3] - button.offsetHeight - GAP)}px`;
  button.style.left = `${clamp(left, canvas[0] + GAP, canvas[2] - button.offsetWidth - GAP)}px`;
}
