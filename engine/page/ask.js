const GAP = 10;
const HANDLE_ROOM = 24;
const LABEL_ROOM = 34;
const BOARD_ROOM = 46;
const VARIANT_ROOM = 56;
const WIDEST = 280;
const NARROWEST = 140;
const SPARK =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/></svg>';

const button = document.createElement("button");
button.id = "ask";
button.type = "button";
button.hidden = true;
button.innerHTML = `${SPARK}<span></span><kbd>${navigator.platform.startsWith("Mac") ? "⌘L" : "Ctrl+L"}</kbd>`;
button.addEventListener("mousedown", (event) => event.preventDefault());
button.addEventListener("click", () => window.editorHost.ask());
document.body.append(button);
const label = button.querySelector("span");

const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

export function onScreen({ x, y, zoom, canvas: [left, top, right, bottom] }, [areaX, areaY, width, height]) {
  const across = (value) => (left + right) / 2 + (value - x) * zoom;
  const down = (value) => (top + bottom) / 2 + (value - y) * zoom;
  return [across(areaX), down(areaY), across(areaX + width), down(areaY + height)];
}

const subject = ({ selected, selectedIds }) => (selectedIds.length === 1 ? selected[0]?.name : `${selectedIds.length} layers`);

export function showAsk({ document: open, view, covered, drawing, board, floating }) {
  const area = !covered && !drawing && open?.selectedArea && onScreen(view, open.selectedArea);
  const clear = view?.clear;
  const wide = clear ? Math.min(clear[2] - clear[0] - 2 * GAP, WIDEST) : 0;
  button.hidden = !area || wide < NARROWEST || area[2] < clear[0] || area[0] > clear[2] || area[3] < clear[1] || area[1] > clear[3];
  if (button.hidden) return;
  button.style.maxWidth = `${wide}px`;
  const text = `Ask about ${subject(open)}`;
  if (label.textContent !== text) label.textContent = text;
  const { offsetWidth, offsetHeight } = button;
  const lowest = clear[3] - GAP - offsetHeight;
  const highest = clear[1] + GAP;
  const isComponent = open.selected.some(({ kind }) => kind === "COMPONENT");
  const above = board ? BOARD_ROOM : LABEL_ROOM;
  const below = isComponent ? VARIANT_ROOM : above;
  const beside = isComponent ? VARIANT_ROOM : board ? BOARD_ROOM : HANDLE_ROOM;
  const [from, to] = [Math.max(area[0], clear[0]), Math.min(area[2], clear[2])];
  const rightmost = clear[2] - offsetWidth - GAP;
  const center = clamp((from + to - offsetWidth) / 2, clear[0] + GAP, rightmost);
  const middle = clamp((Math.max(area[1], clear[1]) + Math.min(area[3], clear[3]) - offsetHeight) / 2, highest, lowest);
  const places = [
    [center, Math.max(area[3] + below, highest)],
    [center, Math.min(area[1] - above - offsetHeight, lowest)],
    [area[2] + beside, middle],
    [area[0] - beside - offsetWidth, middle],
  ];
  const isFree = ([left, top]) =>
    left >= clear[0] + GAP &&
    left <= rightmost &&
    top >= highest &&
    top <= lowest &&
    floating.every(([x, y, farX, farY]) => left + offsetWidth <= x || left >= farX || top + offsetHeight <= y || top >= farY);
  const place = places.find(isFree);
  button.hidden = !place;
  if (place) Object.assign(button.style, { left: `${place[0]}px`, top: `${place[1]}px` });
}
