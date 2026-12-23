import { onScreen, showAsk } from "./ask.js";

const SMALLEST_DRAG = 4;
const EDGES = ["n", "e", "s", "w", "nw", "ne", "se", "sw"];
const NOTHING = { drawing: false, area: null };

const frame = document.createElement("div");
frame.id = "area";
frame.hidden = true;
frame.innerHTML = `<div id="area_hint" hidden>Drag over the part you want to change<kbd>Esc</kbd></div>
<div id="area_box" hidden>${EDGES.map((edge) => `<i data-edge="${edge}"></i>`).join("")}
<div id="area_label" data-edge="move"><span></span><button type="button" aria-label="Remove the area">×</button></div></div>`;
document.body.append(frame);
const canvas = document.getElementById("figcraft_canvas");
const [hint, box, label] = ["area_hint", "area_box", "area_label"].map((id) => document.getElementById(id));

let state = {};
let view;
let place = "";
let blocked = true;
let busy = false;
let inField = false;
let current = NOTHING;
let drag;
let steered = false;

function draw() {
  const marking = Boolean(current.drawing || current.area);
  showAsk({ ...state, covered: state.covered || busy || marking });
  frame.hidden = blocked || !marking;
  if (frame.hidden) return;
  const [left, top] = view.clear;
  const [, , right, bottom] = view.canvas;
  Object.assign(frame.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
  frame.classList.toggle("drawing", current.drawing);
  hint.hidden = !current.drawing || Boolean(current.area);
  box.hidden = !current.area;
  if (!current.area) return;
  const [x, y, farX, farY] = onScreen(view, current.area);
  Object.assign(box.style, { left: `${x - left}px`, top: `${y - top}px`, width: `${farX - x}px`, height: `${farY - y}px` });
  label.hidden = farX < left || x > right || farY < top || y > bottom;
  const inside = y - top < label.offsetHeight + 8;
  label.classList.toggle("inside", inside);
  label.firstChild.textContent = `${current.area[2]} × ${current.area[3]}`;
  const start = x + (inside || x < left ? 8 : -1);
  label.style.left = `${Math.max(left + 8, Math.min(start, right - label.offsetWidth - 8)) - x}px`;
  label.style.top = inside ? `${Math.max(8, top - y + 8)}px` : "";
}

function endDrag() {
  if (drag && frame.hasPointerCapture(drag.pointer)) frame.releasePointerCapture(drag.pointer);
  drag = undefined;
}

function change(next) {
  endDrag();
  current = next;
  draw();
  window.editorHost.publishArea(current);
}

const pageAt = ({ clientX, clientY }) => {
  const [left, top, right, bottom] = view.canvas;
  return [view.x + (clientX - (left + right) / 2) / view.zoom, view.y + (clientY - (top + bottom) / 2) / view.zoom];
};

function between([x, y], [toX, toY]) {
  const [left, top] = [Math.floor(Math.min(x, toX)), Math.floor(Math.min(y, toY))];
  return [left, top, Math.max(1, Math.ceil(Math.max(x, toX)) - left), Math.max(1, Math.ceil(Math.max(y, toY)) - top)];
}

function dragged({ edge, from, area: [x, y, width, height] }, to) {
  const [acrossBy, downBy] = [Math.round(to[0] - from[0]), Math.round(to[1] - from[1])];
  if (edge === "move") return [x + acrossBy, y + downBy, width, height];
  const start = [x + (edge.includes("w") ? acrossBy : 0), y + (edge.includes("n") ? downBy : 0)];
  const end = [x + width + (edge.includes("e") ? acrossBy : 0), y + height + (edge.includes("s") ? downBy : 0)];
  return between(start, end);
}

frame.addEventListener("pointerdown", (event) => {
  if (drag || event.button !== 0 || event.target.closest("button")) return;
  const edge = event.target.closest("[data-edge]")?.dataset.edge;
  if (!edge && !current.drawing) return;
  event.preventDefault();
  frame.setPointerCapture(event.pointerId);
  drag = {
    pointer: event.pointerId,
    edge: current.drawing ? undefined : edge,
    from: pageAt(event),
    at: [event.clientX, event.clientY],
    before: current,
  };
});

function followPointer(event) {
  const moved = Math.hypot(event.clientX - drag.at[0], event.clientY - drag.at[1]) >= SMALLEST_DRAG;
  if (!moved && current === drag.before) return;
  const to = pageAt(event);
  const area = drag.edge ? dragged({ ...drag, area: drag.before.area }, to) : between(drag.from, to);
  current = { ...current, area };
  draw();
}

function cancelDrag() {
  if (drag) current = drag.before;
  endDrag();
}

frame.addEventListener("pointermove", (event) => {
  if (steered) canvas.dispatchEvent(new MouseEvent("mouseleave"));
  steered = false;
  if (event.pointerId === drag?.pointer) followPointer(event);
});

frame.addEventListener("pointerup", (event) => {
  if (event.pointerId !== drag?.pointer) return;
  followPointer(event);
  if (current === drag.before) return endDrag();
  const drew = current.drawing;
  change({ drawing: false, area: current.area });
  if (drew) window.editorHost.ask();
});

frame.addEventListener("pointercancel", (event) => {
  if (event.pointerId !== drag?.pointer) return;
  cancelDrag();
  draw();
});

frame.addEventListener("contextmenu", (event) => event.preventDefault());

frame.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    frame.classList.add("through");
    canvas.dispatchEvent(new MouseEvent("mousemove", event));
    canvas.dispatchEvent(new WheelEvent("wheel", event));
    frame.classList.remove("through");
    steered = true;
  },
  { passive: false },
);

label.querySelector("button").addEventListener("click", () => change(NOTHING));

window.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Escape" || frame.hidden || busy || inField) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    change(NOTHING);
  },
  { capture: true },
);

export function setArea({ drawing = false, area = null, document: key, page }) {
  if (key !== undefined && JSON.stringify([key, page]) !== place) throw new Error("the document changed");
  if (blocked && (drawing || area)) throw new Error(state.focused ? "Leave Focus view to mark an area." : "The canvas is not in view.");
  if (busy && drawing) throw new Error("Finish your edit in the editor, then mark an area.");
  change({ drawing, area });
}

export function followArea(latest) {
  const { document: open, covered, working, typing, focused } = latest;
  state = latest;
  view = latest.view;
  blocked = covered || !open || focused;
  busy = working;
  inField = typing;
  const here = JSON.stringify([open?.key, open?.page.id]);
  if ((here !== place || focused) && (current.drawing || current.area)) change(NOTHING);
  place = here;
  if (blocked) cancelDrag();
  frame.classList.toggle("quiet", working);
  draw();
}
