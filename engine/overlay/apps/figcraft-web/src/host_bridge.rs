use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, VecDeque};
use std::hash::{DefaultHasher, Hash as _, Hasher as _};
use std::sync::{Arc, Weak};

use base64::Engine as _;
use figcraft_engine::doc::geom::{Affine, Rect, Shape as _, Vec2, transform_rect_bbox};
use figcraft_engine::doc::{Document, MaskType, Node, NodeId, NodeKind};
use figcraft_engine::params::id_of;
use figcraft_engine::{DocState, all_commands};
use figcraft_ui_egui::{FigApp, control};
use serde_json::{Value, json};
use wasm_bindgen::{JsCast as _, JsValue, closure::Closure};

const MAX_IMAGE_SIDE: f64 = 4096.0;
const MAX_IMAGE_SCALE: f64 = 4.0;
const MAX_LISTED: usize = 100;
const MAX_DEPTH: u64 = 64;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
const CHANGED: &str = "the document changed";
const GONE: &str = "this is no longer in the design";
const NOT_IN_FRONT: &str = "no design is in front";
const BUSY: &str = "the person is in the middle of an edit in the editor";
const PREVIEWING: &str = "the editor shows a preview, not the design itself; close it first";

struct Call {
    method: String,
    params: String,
    bytes: Vec<u8>,
    resolve: js_sys::Function,
}

struct Current {
    doc: Arc<Document>,
    id: u64,
}

#[derive(Default)]
struct Contents {
    last: u64,
    known: HashMap<*const Document, (Weak<Document>, u64)>,
    current: HashMap<u64, Current>,
}

impl Contents {
    fn find(&self, doc: &Arc<Document>) -> Option<u64> {
        self.known.get(&Arc::as_ptr(doc)).map(|(_, id)| *id)
    }

    fn note(&mut self, doc: &Arc<Document>, id: u64) {
        self.known.retain(|_, (known, _)| known.strong_count() > 0);
        self.known.insert(Arc::as_ptr(doc), (Arc::downgrade(doc), id));
    }

    fn of(&mut self, ds: &DocState) -> u64 {
        let doc = ds.document_itself();
        let current = self.current.get(&ds.uid);
        if let Some(current) = current
            && Arc::ptr_eq(&current.doc, doc)
        {
            return current.id;
        }
        let same = current.filter(|current| ds.interaction.is_none() && *current.doc == **doc).map(|current| current.id);
        let known = self.find(doc);
        let id = known.or(same).unwrap_or_else(|| {
            self.last += 1;
            self.last
        });
        if known.is_none() {
            self.note(doc, id);
        }
        self.current.insert(ds.uid, Current { doc: doc.clone(), id });
        id
    }
}

thread_local! {
    static CALLS: RefCell<VecDeque<Call>> = const { RefCell::new(VecDeque::new()) };
    static LAST_STATE: RefCell<String> = const { RefCell::new(String::new()) };
    static RUN: String = format!("{:x}", (js_sys::Math::random() * 2f64.powi(53)) as u64);
    static PEN: Cell<Option<u64>> = const { Cell::new(None) };
    static CONTENTS: RefCell<Contents> = RefCell::default();
}

pub fn install(ctx: egui::Context) {
    let Some(window) = web_sys::window() else { return };
    let call = Closure::<dyn FnMut(String, String, js_sys::Uint8Array) -> js_sys::Promise>::new(move |method: String, params: String, bytes: js_sys::Uint8Array| {
        let ctx = ctx.clone();
        js_sys::Promise::new(&mut |resolve, _| {
            let call = Call { method: method.clone(), params: params.clone(), bytes: bytes.to_vec(), resolve };
            CALLS.with_borrow_mut(|calls| calls.push_back(call));
            ctx.request_repaint();
        })
    });
    if js_sys::Reflect::set(&window, &"editorCall".into(), call.as_ref().unchecked_ref()).is_ok() {
        call.forget();
    }
}

pub fn drain(app: &mut FigApp, ctx: &egui::Context) {
    while CALLS.with_borrow(|calls| calls.front().is_some_and(|call| !(edits(&call.method) && ctx.input(|input| input.pointer.any_down())))) {
        let Some(call) = CALLS.with_borrow_mut(VecDeque::pop_front) else { return };
        let result = serde_json::from_str(&call.params).map_err(|e| e.to_string()).and_then(|params| answer(app, ctx, &call.method, params, &call.bytes));
        let reply = js_sys::Object::new();
        let (key, value) = match result {
            Ok(value) => ("result", value),
            Err(error) => ("error", error.into()),
        };
        js_sys::Reflect::set(&reply, &key.into(), &value).ok();
        js_sys::Reflect::set(&reply, &"state".into(), &state(app, ctx).to_string().into()).ok();
        call.resolve.call1(&JsValue::NULL, &reply).ok();
        ctx.request_repaint();
    }
}

fn follow_pen(app: &FigApp) {
    let drawing = app.session.tool.pen.is_some();
    PEN.set(PEN.get().or_else(|| app.session.ds().ok().map(|ds| ds.uid)).filter(|_| drawing));
}

pub fn publish_state(app: &FigApp, ctx: &egui::Context) {
    follow_pen(app);
    let state = state(app, ctx).to_string();
    let changed = LAST_STATE.with_borrow_mut(|last| {
        let changed = *last != state;
        if changed {
            last.clone_from(&state);
        }
        changed
    });
    if !changed {
        return;
    }
    let Some(window) = web_sys::window() else { return };
    if let Ok(listener) = js_sys::Reflect::get(&window, &"editorStateChanged".into())
        && let Some(listener) = listener.dyn_ref::<js_sys::Function>()
    {
        listener.call1(&JsValue::NULL, &state.into()).ok();
    }
}

fn edits(method: &str) -> bool {
    matches!(method, "run" | "show" | "goTo")
}

fn away(app: &FigApp) -> bool {
    app.ui.home || app.ui.present.is_some()
}

fn front(app: &FigApp) -> Option<&DocState> {
    app.session.ds().ok().filter(|_| !away(app))
}

fn drawing(app: &FigApp) -> bool {
    app.session.tool.pen.is_some() && app.session.ds().is_ok_and(|ds| PEN.get() == Some(ds.uid))
}

fn busy(app: &FigApp) -> bool {
    drawing(app) || app.session.ds().is_ok_and(|ds| ds.interaction.as_ref().is_some_and(|i| i.control_click.is_none()))
}

fn finish_edit(app: &mut FigApp, params: &Value) -> Result<(), String> {
    let ds = app.session.ds().map_err(|e| e.to_string())?;
    if json!(key(ds)) != params["document"] {
        return Err(CHANGED.to_owned());
    }
    let typing = ds.text_edit.is_some();
    if drawing(app) {
        app.session.pen_finish().map_err(|e| e.to_string())?;
    }
    if app.session.ds().is_ok_and(|ds| ds.vector_edit.is_some()) {
        app.session.execute("vector.edit.end", &json!({})).map_err(|e| e.to_string())?;
    }
    app.session.execute("text.endPreview", &json!({})).map_err(|e| e.to_string())?;
    if typing {
        app.session.execute("text.edit.end", &json!({})).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn show(app: &mut FigApp, params: &Value) -> Result<(), String> {
    let ds = app.session.ds().map_err(|e| e.to_string())?;
    if json!(key(ds)) != params["document"] {
        return Err(CHANGED.to_owned());
    }
    let wanted = params["identity"].as_str().ok_or("`identity` must be text")?.to_owned();
    let layers: Vec<NodeId> = params["layers"].as_array().into_iter().flatten().filter_map(id_of).collect();
    let doc = ds.document_itself();
    let hidden = ds.focused().is_some_and(|focus| layers.is_empty() || layers.iter().any(|id| *id != focus && !doc.ancestors(*id).contains(&focus)));
    if !hidden && ds.selection == layers && identity(doc, ds.page, &ds.selection).as_ref() == Some(&wanted) {
        return Ok(());
    }
    let page = id_of(&params["page"]).ok_or("`page` must be a page id")?;
    if identity(doc, page, &layers).as_ref() != Some(&wanted) || layers.iter().any(|id| doc.page_of(*id) != Some(page)) {
        return Err(GONE.to_owned());
    }
    if hidden {
        app.session.execute("dev.unfocus", &json!({})).map_err(|e| e.to_string())?;
    }
    app.session.execute("page.select", &json!({"id": page})).map_err(|e| e.to_string())?;
    let select = if layers.is_empty() { "select.none" } else { "select.set" };
    let ids = if layers.is_empty() { json!({}) } else { json!({"ids": layers}) };
    app.session.execute(select, &ids).map_err(|e| e.to_string())?;
    match app.session.ds() {
        Ok(ds) if identity(ds.document_itself(), ds.page, &ds.selection).as_ref() == Some(&wanted) => Ok(()),
        _ => Err(GONE.to_owned()),
    }
}

fn exact(value: Value) -> Value {
    match value {
        Value::Number(number) if number.as_u64().is_some_and(|number| number > MAX_SAFE_INTEGER) => number.to_string().into(),
        Value::Array(items) => items.into_iter().map(exact).collect(),
        Value::Object(fields) => fields.into_iter().map(|(key, value)| (key, exact(value))).collect::<serde_json::Map<_, _>>().into(),
        other => other,
    }
}

fn answer(app: &mut FigApp, ctx: &egui::Context, method: &str, mut params: Value, bytes: &[u8]) -> Result<JsValue, String> {
    if let Some(expected) = params.get("expected")
        && *expected != front(app).map_or(Value::Null, position)
    {
        return Err(CHANGED.to_owned());
    }
    let about_front = matches!(method, "finishEdit" | "show" | "inspect" | "goTo") || method == "image";
    if about_front && front(app).is_none() {
        return Err(NOT_IN_FRONT.to_owned());
    }
    let theme = matches!(params["command"].as_str(), Some("view.themeLight" | "view.themeDark"));
    let opens = matches!(params["command"].as_str(), Some("file.open" | "file.new"));
    if method == "run" && !theme && !opens && front(app).is_none() {
        return Err(NOT_IN_FRONT.to_owned());
    }
    if edits(method) && !theme && (busy(app) || app.session.tool.pen.is_some()) {
        return Err(BUSY.to_owned());
    }
    if matches!(method, "run" | "placeImage") && !params["expected"].is_null() && app.session.ds().is_ok_and(|ds| ds.vector_edit.is_some()) {
        return Err(BUSY.to_owned());
    }
    let ds = app.session.ds().ok();
    let version = ds.is_some_and(|ds| ds.preview.is_some()) && params["command"] != "version.exitPreview";
    let text_preview = ds.is_some_and(|ds| ds.text_preview.is_some());
    let shown = version && method == "image";
    if !theme && (shown || (version || text_preview) && matches!(method, "run" | "show" | "inspect" | "goTo")) {
        return Err(PREVIEWING.to_owned());
    }
    let text = |value: Value| exact(value).to_string().into();
    match method {
        "finishEdit" => finish_edit(app, &params).map(|()| JsValue::NULL),
        "show" => show(app, &params).map(|()| JsValue::NULL),
        "run" => {
            if !params["params"].is_object() {
                return Err("`params` must be an object".to_owned());
            }
            if !bytes.is_empty() {
                params["params"]["data"] = base64::engine::general_purpose::STANDARD.encode(bytes).into();
            }
            control::handle(app, ctx, "engine.execute", &params).map(text)
        }
        "inspect" => {
            params["depth"] = params["depth"].as_u64().unwrap_or(MAX_DEPTH).min(MAX_DEPTH).into();
            control::handle(app, ctx, if params["id"].is_null() { "document.inspect" } else { "node.get" }, &params).map(text)
        }
        "closeLayers" => {
            app.ui.close_left_panel();
            Ok(JsValue::NULL)
        }
        "commands" => {
            let list = all_commands().iter().map(|c| json!({"id": c.id, "label": c.label, "params": c.params, "menu": c.menu(), "edits": c.history}));
            Ok(text(list.collect()))
        }
        "goTo" => go_to(app, &params).map(|()| JsValue::NULL),
        "image" => image(app, &params),
        _ => Err(format!("unknown method `{method}`")),
    }
}

fn go_to(app: &mut FigApp, params: &Value) -> Result<(), String> {
    app.session.settle_click().map_err(|e| e.to_string())?;
    let ds = app.session.ds().map_err(|e| e.to_string())?;
    if json!(key(ds)) != params["document"] || json!(content(ds)) != params["from"] {
        return Err(CHANGED.to_owned());
    }
    let to = params["to"].as_u64().ok_or("`to` must be a number")?;
    let steps_to = |stack: &[figcraft_engine::HistoryEntry]| {
        let at = CONTENTS.with_borrow(|contents| stack.iter().rposition(|step| contents.find(&step.doc) == Some(to)))?;
        Some(stack.len() - at)
    };
    let (command, steps) = match (steps_to(&ds.history.undo), steps_to(&ds.history.redo)) {
        (Some(back), _) => ("edit.undo", back),
        (None, Some(forward)) => ("edit.redo", forward),
        (None, None) => return Err("the editor no longer keeps that step".to_owned()),
    };
    for _ in 0..steps {
        app.session.execute(command, &json!({"scope": "file"})).map_err(|e| e.to_string())?;
    }
    match app.session.ds() {
        Ok(ds) if content(ds) == to => Ok(()),
        _ => Err("the design did not go back to that step completely".to_owned()),
    }
}

fn image(app: &FigApp, params: &Value) -> Result<JsValue, String> {
    let ds = app.session.ds().map_err(|e| e.to_string())?;
    let mut doc = ds.document_itself().in_srgb();
    let layer = (!params["layer"].is_null()).then(|| id_of(&params["layer"]).ok_or("`layer` must be a layer id")).transpose()?;
    let page = match layer {
        Some(id) => doc.page_of(id).ok_or("that layer does not exist")?,
        None => ds.page,
    };
    let alone = layer.or_else(|| ds.focused());
    unmask(&mut doc, alone);
    let area = match params["area"].as_array() {
        Some(area) => match area.iter().filter_map(Value::as_f64).collect::<Vec<_>>()[..] {
            [x, y, width, height] => [x, y, width, height],
            _ => return Err("`area` needs four numbers".to_owned()),
        },
        None => {
            let bounds = match alone {
                Some(id) => layer_bounds(&doc, id),
                None => painted_bounds(&doc, doc.node(page).map_or(&[], |page| &page.children)),
            };
            area_of(bounds.ok_or("there is nothing to show")?)
        }
    };
    let layers = params["layers"].as_array().into_iter().flatten().filter_map(id_of);
    let painted = layers.filter_map(|id| layer_bounds(&doc, id)).reduce(|a, b| a.union(b));
    let area = painted.map_or(area, |painted| area_of(painted.union(Rect::new(area[0], area[1], area[0] + area[2], area[1] + area[3]))));
    let [x, y, width, height] = area;
    if !(area.iter().all(|value| value.is_finite()) && width > 0.0 && height > 0.0) {
        return Err("there is nothing to show".to_owned());
    }
    let max_side = params["maxSide"].as_f64().unwrap_or(1568.0).clamp(1.0, MAX_IMAGE_SIDE);
    let max_scale = params["maxScale"].as_f64().unwrap_or(1.0).clamp(0.01, MAX_IMAGE_SCALE);
    let scale = (max_side / width.max(height)).min(max_scale);
    let size = |length: f64| (length * scale).round().max(1.0) as u32;
    let view = figcraft_render::View { origin: (x, y), scale, width: size(width), height: size(height) };
    let options = figcraft_render::Options { solo: alone, ..Default::default() };
    let picture = figcraft_render::render_view(&doc, page, &view, &options).ok_or("the picture could not be drawn")?;
    let reply = js_sys::Object::new();
    let set = |key: &str, value: JsValue| js_sys::Reflect::set(&reply, &key.into(), &value).map_err(|_| "the picture could not be returned".to_owned());
    set("area", js_sys::Array::of4(&x.into(), &y.into(), &width.into(), &height.into()).into())?;
    set("width", view.width.into())?;
    set("height", view.height.into())?;
    let pixels = picture.pixels().iter().flat_map(|pixel| {
        let color = pixel.demultiply();
        [color.red(), color.green(), color.blue(), color.alpha()]
    });
    set("pixels", js_sys::Uint8Array::from(pixels.collect::<Vec<u8>>().as_slice()).into())?;
    Ok(reply.into())
}

fn unmask(doc: &mut Cow<Document>, layer: Option<NodeId>) {
    let mask = layer.filter(|id| doc.node(*id).is_some_and(|node| node.is_mask));
    if let Some(node) = mask.and_then(|id| doc.to_mut().node_mut(id)) {
        node.is_mask = false;
    }
}

fn cuts(doc: &Document, node: &Node) -> bool {
    let cutter = |node: &Node| node.is_mask && node.mask_type == MaskType::Vector;
    cutter(node) || doc.ancestors(node.id).into_iter().filter_map(|id| doc.node(id)).any(cutter)
}

fn reach(doc: &Document, node: &Node, world: Affine, own: Rect) -> Rect {
    let glyphs = figcraft_text::layout_node(node).and_then(|(text, down)| {
        let outline = node.outline_reach();
        let ink = (text.ink_bounds()? + Vec2::new(0.0, down)).inflate(outline, outline);
        Some(transform_rect_bbox(world, ink).inflate(node.effect_paint_reach(), node.effect_paint_reach()))
    });
    let outline = cuts(doc, node).then(|| figcraft_render::subtree_outline(doc, node, 0)).flatten().map(|(path, _)| (world * path).bounding_box());
    [glyphs, outline].into_iter().flatten().fold(own, |all, bounds| all.union(bounds))
}

fn layer_bounds(doc: &Document, id: NodeId) -> Option<Rect> {
    let own = |node: &Node, world: Affine| (!node.draws_nothing() || cuts(doc, node)).then(|| reach(doc, node, world, node.own_export_bounds(world)));
    let inside = doc.world_render_bounds_with(id, &own, &|node, inside| node.grow_by_export_effects(inside));
    [figcraft_render::export_bounds(doc, id), inside].into_iter().flatten().reduce(|a, b| a.union(b))
}

fn painted_bounds(doc: &Document, layers: &[NodeId]) -> Option<Rect> {
    let faded = |id: NodeId| doc.node(id).is_some_and(|node| node.opacity <= 0.0);
    let paints = |node: &Node| !(node.is_page() || node.kind == NodeKind::Group || node.draws_nothing() || faded(node.id) || doc.ancestors(node.id).into_iter().any(faded));
    let own = |node: &Node, world: Affine| (paints(node) || cuts(doc, node)).then(|| reach(doc, node, world, node.own_paint_bounds(world)));
    let drawn = |id: &&NodeId| doc.node(**id).is_some_and(|node| node.visible && (!node.is_mask || node.show_mask));
    let bounds = |id: &NodeId| doc.world_render_bounds_with(*id, &own, &|node, inside| node.grow_by_effects(inside));
    layers.iter().filter(drawn).filter_map(bounds).reduce(|a, b| a.union(b))
}

fn key(ds: &DocState) -> String {
    RUN.with(|run| format!("{run}-{}", ds.uid))
}

fn content(ds: &DocState) -> u64 {
    CONTENTS.with_borrow_mut(|contents| contents.of(ds))
}

fn position(ds: &DocState) -> Value {
    exact(json!([key(ds), content(ds), ds.page, ds.selection]))
}

fn identity(doc: &Document, page: NodeId, layers: &[NodeId]) -> Option<String> {
    let mut layers = layers.iter().map(|id| doc.node(*id).map(|node| (*id, node.guid))).collect::<Option<Vec<_>>>()?;
    layers.sort_unstable();
    let mut hasher = DefaultHasher::new();
    (page, doc.node(page)?.guid, layers).hash(&mut hasher);
    Some(format!("{:x}", hasher.finish()))
}

fn layer(doc: &Document, id: NodeId) -> Option<Value> {
    let node = doc.node(id)?;
    Some(json!({"id": id, "name": node.name, "kind": node.kind.type_name(), "bounds": doc.world_bounds(id).map(area_of)}))
}

fn area_of(bounds: Rect) -> [f64; 4] {
    [bounds.x0, bounds.y0, bounds.width(), bounds.height()]
}

fn state(app: &FigApp, ctx: &egui::Context) -> Value {
    let docs = &app.session.docs;
    CONTENTS.with_borrow_mut(|contents| contents.current.retain(|uid, _| docs.iter().any(|ds| ds.uid == *uid)));
    let unsaved = docs.iter().filter(|ds| ds.is_dirty()).map(|ds| ds.document_itself().name.as_str()).collect::<Vec<_>>();
    let Ok(ds) = app.session.ds() else {
        return json!({"document": null, "unsaved": unsaved, "home": away(app), "covered": true});
    };
    let doc = ds.document_itself();
    let points = f64::from(ctx.zoom_factor());
    let canvas = app.canvas.rect;
    let canvas = [canvas.min.x, canvas.min.y, canvas.max.x, canvas.max.y].map(|side| f64::from(side) * points);
    exact(json!({
        "covered": app.canvas_covered(),
        "unsaved": unsaved,
        "home": away(app) || ds.preview.is_some(),
        "view": {
            "x": ds.view.cx,
            "y": ds.view.cy,
            "zoom": ds.view.zoom * points,
            "canvas": canvas,
        },
        "document": {
            "key": key(ds),
            "position": position(ds),
            "identity": identity(doc, ds.page, &ds.selection),
            "name": doc.name,
            "path": ds.path,
            "dirty": ds.is_dirty(),
            "revision": content(ds),
            "undoable": ds.history.undo.iter().chain(&ds.history.redo).filter_map(|step| CONTENTS.with_borrow(|contents| contents.find(&step.doc))).collect::<Vec<_>>(),
            "page": {"id": ds.page, "name": doc.node(ds.page).map(|page| page.name.as_str())},
            "pages": doc.pages.len(),
            "selected": ds.selection.iter().take(MAX_LISTED).filter_map(|id| layer(doc, *id)).collect::<Vec<_>>(),
            "selectedIds": ds.selection,
            "selectedArea": doc.bounds_of(&ds.selection).map(area_of),
        }
    }))
}
