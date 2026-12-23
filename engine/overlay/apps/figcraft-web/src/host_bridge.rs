use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{DefaultHasher, Hash as _, Hasher as _};
use std::path::Path;
use std::sync::{Arc, Weak};

use base64::Engine as _;
use figcraft_engine::board::is_board;
use figcraft_engine::doc::geom::kurbo::{Line, ParamCurve as _, PathSeg};
use figcraft_engine::doc::geom::{Affine, BezPath, Point, Rect, Shape as _, Vec2, transform_rect_bbox};
use figcraft_engine::doc::geometry::shape_path;
use figcraft_engine::doc::color::{BlendMode, Color, ImageScaleMode, Paint, PaintKind};
use figcraft_engine::doc::{BOARD_PAGE, Document, Effect, EffectKind, MaskType, Node, NodeId, NodeKind, Sizing, StrokeAlign, each_repeat};
use figcraft_engine::params::id_of;
use figcraft_engine::{DocState, ToolId, all_commands};
use figcraft_render::retained::pattern_sources_of;
use figcraft_render::shadow::outline_caster;
use figcraft_ui_egui::pending_open::PendingOpen;
use figcraft_ui_egui::{FigApp, control, menus, tabs, windows};
use serde_json::{Value, json};
use wasm_bindgen::{JsCast as _, JsValue, closure::Closure};

const MAX_IMAGE_SIDE: f64 = 4096.0;
const MAX_IMAGE_SCALE: f64 = 4.0;
const MAX_LISTED: usize = 100;
const MAX_COPIED: usize = 100_000;
const MAX_DEPTH: u64 = 64;
const RULER: f32 = 20.0;
const EMPTY_PAGE: (f64, f64) = (960.0, 640.0);
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
const CHANGED: &str = "the document changed";
const FOCUSED: &str = "Leave Focus view to mark an area.";
const GONE: &str = "this is no longer in the design";
const NOT_IN_FRONT: &str = "no design is in front";
const BUSY: &str = "the person is in the middle of an edit in the editor";
const MASKED: &str = "the layers here end with a mask, which would cut the picture; group the mask with its layers first";
const UNFOCUS: &str = "Leave Focus view to add the picture.";
const ALTERED: &str = "that picture was changed after it was placed, so it was left as it is; tell the person what is left to do";
const PREVIEWING: &str = "the editor shows a preview, not the design itself; close it first";

struct Call {
    method: String,
    params: String,
    bytes: Vec<u8>,
    resolve: js_sys::Function,
}

impl Call {
    fn reply(&self, result: Result<JsValue, String>, state: &str) {
        let reply = js_sys::Object::new();
        let (key, value) = match result {
            Ok(value) => ("result", value),
            Err(error) => ("error", error.into()),
        };
        js_sys::Reflect::set(&reply, &key.into(), &value).ok();
        js_sys::Reflect::set(&reply, &"state".into(), &state.into()).ok();
        self.resolve.call1(&JsValue::NULL, &reply).ok();
    }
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
    static SHOWN: RefCell<Vec<Shown>> = const { RefCell::new(Vec::new()) };
    static CLOSING: Cell<bool> = const { Cell::new(false) };
}

pub fn install(ctx: egui::Context) {
    let Some(window) = web_sys::window() else { return };
    let call = Closure::<dyn FnMut(String, String, js_sys::Uint8Array) -> js_sys::Promise>::new(move |method: String, params: String, bytes: js_sys::Uint8Array| {
        let ctx = ctx.clone();
        js_sys::Promise::new(&mut |resolve, _| {
            if method == "cancelEdits" {
                cancel_edits(&params);
            }
            let call = Call { method: method.clone(), params: params.clone(), bytes: bytes.to_vec(), resolve };
            CALLS.with_borrow_mut(|calls| calls.push_back(call));
            ctx.request_repaint();
        })
    });
    if js_sys::Reflect::set(&window, &"editorCall".into(), call.as_ref().unchecked_ref()).is_ok() {
        call.forget();
    }
}

fn turn_of(params: &str) -> Option<Value> {
    serde_json::from_str::<Value>(params).ok()?.get("turn").cloned()
}

fn cancel_edits(params: &str) {
    let stopped = turn_of(params);
    let waiting = CALLS.with_borrow_mut(std::mem::take);
    let (own, others): (VecDeque<Call>, VecDeque<Call>) = waiting.into_iter().partition(|call| stopped.is_some() && turn_of(&call.params) == stopped);
    CALLS.with_borrow_mut(|calls| *calls = others);
    for call in own {
        call.reply(Err("the reply was stopped".to_owned()), &LAST_STATE.with_borrow(String::clone));
    }
}

fn leave_field(ctx: &egui::Context) -> bool {
    let field = ctx.memory(|memory| memory.focused()).filter(|_| ctx.text_edit_focused());
    if let Some(field) = field {
        ctx.memory_mut(|memory| memory.surrender_focus(field));
        ctx.request_repaint();
    }
    field.is_some()
}

fn front_is(method: &str) -> bool {
    CALLS.with_borrow(|calls| calls.front().is_some_and(|call| call.method == method))
}

fn answer_next(app: &mut FigApp, ctx: &egui::Context) {
    let Some(call) = CALLS.with_borrow_mut(VecDeque::pop_front) else { return };
    let late = CLOSING.get() && (edits(&call.method) || matches!(&*call.method, "finishEdit" | "menu" | "open"));
    let result = if late {
        Err("the app is closing".to_owned())
    } else {
        serde_json::from_str(&call.params).map_err(|e| e.to_string()).and_then(|params: Value| {
            let job = params["job"].as_str().map_or(JsValue::UNDEFINED, JsValue::from_str);
            crate::host_files::during(job, || answer(app, ctx, &call.method, params, &call.bytes))
        })
    };
    let state = state(app, ctx).to_string();
    publish(&state);
    call.reply(result, &state);
    ctx.request_repaint();
}

pub fn drain(app: &mut FigApp, ctx: &egui::Context) {
    while CALLS.with_borrow(|calls| calls.front().is_some_and(|call| !matches!(&*call.method, "close" | "stay") && !(edits(&call.method) && ctx.input(|input| input.pointer.any_down())))) {
        if front_is("menu") && leave_field(ctx) {
            return;
        }
        answer_next(app, ctx);
    }
}

fn follow_pen(app: &FigApp) {
    let drawing = app.session.tool.pen.is_some();
    PEN.set(PEN.get().or_else(|| app.session.ds().ok().map(|ds| ds.uid)).filter(|_| drawing));
}

type Shown = (u64, Arc<Document>, u64, bool);

fn ask_again(app: &mut FigApp, ctx: &egui::Context) {
    let shown = app.session.docs.iter().map(|ds| (ds.uid, ds.document_itself().clone(), ds.history_edits, ds.is_dirty())).collect();
    let before: Vec<Shown> = SHOWN.replace(shown);
    let known = |ds: &DocState| before.iter().any(|(uid, doc, edits, dirty)| *uid == ds.uid && *dirty && *edits == ds.history_edits && Arc::ptr_eq(doc, ds.document_itself()));
    if app.ui.quit && !CLOSING.get() && app.session.docs.iter().any(|ds| ds.is_dirty() && !known(ds)) {
        app.ui.quit = false;
        windows::request_close(app, ctx);
    }
}

pub fn hold_input(input: &mut egui::RawInput) {
    if CLOSING.get() {
        input.events.clear();
        input.dropped_files.clear();
    }
}

pub fn publish_state(app: &mut FigApp, ctx: &egui::Context) {
    ask_again(app, ctx);
    if front_is("stay") || front_is("close") && !leave_field(ctx) {
        answer_next(app, ctx);
    }
    CLOSING.set(app.ui.quit);
    follow_pen(app);
    publish(&state(app, ctx).to_string());
}

fn publish(state: &str) {
    let changed = LAST_STATE.with_borrow_mut(|last| {
        let changed = *last != state;
        if changed {
            state.clone_into(last);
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
    matches!(method, "run" | "show" | "goTo" | "placeImage" | "front" | "closeDesign")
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
    if params["expected"].is_null() && (drawing(app) || ds.vector_edit.is_some()) {
        return Err("Finish your path in the editor first.".to_owned());
    }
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
    if params["area"].is_array() && ds.page == page && ds.focused().is_some() {
        return Err(FOCUSED.to_owned());
    }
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
    if let Some(about) = params.get("about")
        && *about != front(app).map_or(Value::Null, |ds| key(ds).into())
    {
        return Err(CHANGED.to_owned());
    }
    if front(app).is_some_and(|ds| written_by(app, ds, &params).any(|tab| tab.preview.is_some())) {
        return Err("this design or one of its branches shows an older version; end that preview first".to_owned());
    }
    if let Some(reviewed) = params.get("reviewed")
        && stamp(app, &app.session.docs[place_of(app, &reviewed["document"])?]) != reviewed["stamp"]
    {
        return Err(CHANGED.to_owned());
    }
    let about_front = matches!(method, "finishEdit" | "show" | "inspect" | "goTo" | "layersIn" | "placeImage" | "original") || method == "image" && params["revision"].is_null();
    if about_front && front(app).is_none() {
        return Err(NOT_IN_FRONT.to_owned());
    }
    let theme = matches!(params["command"].as_str(), Some("view.themeLight" | "view.themeDark"));
    let opens = matches!(params["command"].as_str(), Some("file.open" | "file.new" | "file.newBoard" | "file.newFromTemplate"));
    let lists = params["command"] == "template.list";
    if method == "run" && !theme && !opens && !lists && front(app).is_none() {
        return Err(NOT_IN_FRONT.to_owned());
    }
    if edits(method) && !theme && (busy(app) || app.session.tool.pen.is_some()) {
        return Err(BUSY.to_owned());
    }
    if matches!(method, "run" | "placeImage") && !params["expected"].is_null() && app.session.ds().is_ok_and(|ds| ds.vector_edit.is_some()) {
        return Err(BUSY.to_owned());
    }
    let ds = app.session.ds().ok();
    if method == "goTo" && ds.is_some_and(|ds| ds.vector_edit.is_some()) {
        return Err(BUSY.to_owned());
    }
    let version = ds.is_some_and(|ds| ds.preview.is_some()) && params["command"] != "version.exitPreview";
    let text_preview = ds.is_some_and(|ds| ds.text_preview.is_some());
    let shown = version && method == "image" && params["revision"].is_null();
    if !theme && (shown || (version || text_preview) && matches!(method, "run" | "show" | "inspect" | "goTo" | "placeImage" | "original")) {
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
            let batch = params["command"] == "command.batch";
            let before = app.session.ds().ok().filter(|_| batch).map(|ds| (ds.uid, content(ds), ds.doc.clone(), ds.history.clone()));
            let result = control::handle(app, ctx, "engine.execute", &params);
            if let Some((uid, revision, doc, history)) = before
                && let Some(ds) = app.session.docs.iter_mut().find(|ds| ds.uid == uid)
                && ds.interaction.is_none()
                && !Arc::ptr_eq(&ds.doc, &doc)
                && content(ds) == revision
            {
                ds.doc = doc;
                ds.history = history;
            }
            if batch && !params["job"].is_null() {
                leave_modes(app);
            }
            if opens
                && result.is_ok()
                && let Some(made) = app.session.ds().ok().map(key)
            {
                bring_to_front(app, ctx, &json!({"document": made}))?;
            }
            result.map(text)
        }
        "inspect" => {
            params["depth"] = params["depth"].as_u64().unwrap_or(MAX_DEPTH).min(MAX_DEPTH).into();
            control::handle(app, ctx, if params["id"].is_null() { "document.inspect" } else { "node.get" }, &params).map(text)
        }
        "open" => {
            let path = params["path"].as_str().ok_or("`path` must be text")?;
            let label = Path::new(path).file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
            app.ui.pending_opens.push(PendingOpen { label, params: json!({"path": path}), command: "file.open", target: None, read: None, opened: None });
            Ok(JsValue::NULL)
        }
        "menu" => {
            menus::invoke(app, params["command"].as_str().unwrap_or_default());
            Ok(JsValue::NULL)
        }
        "close" => {
            if params["until"].as_f64().is_some_and(|until| js_sys::Date::now() > until) {
                return Err("the question came too late".to_owned());
            }
            windows::request_close(app, ctx);
            Ok(JsValue::NULL)
        }
        "stay" => {
            app.ui.quit = false;
            app.ui.confirm_close = false;
            Ok(JsValue::NULL)
        }
        "closeLayers" => {
            app.ui.close_left_panel();
            Ok(JsValue::NULL)
        }
        "commands" => {
            let list = all_commands().iter().map(|c| json!({"id": c.id, "label": c.label, "params": c.params, "menu": c.menu(), "edits": c.history}));
            Ok(text(list.collect()))
        }
        "cancelEdits" => Ok(JsValue::NULL),
        "documents" => {
            let list = app.session.docs.iter().map(|ds| {
                let main = ds.branch_of.as_ref().and_then(|(main, _)| app.session.docs.iter().find(|ds| ds.uid == *main)).map(key);
                let dirty = ds.is_dirty() || branches_of(app, ds).any(DocState::is_dirty);
                let branch = ds.branch_of.as_ref().map(|(_, id)| id);
                json!({"key": key(ds), "name": ds.document_itself().name, "path": ds.path, "dirty": dirty, "blank": blank(ds), "revision": content(ds), "stamp": stamp(app, ds), "main": main, "branch": branch})
            });
            Ok(text(list.collect()))
        }
        "front" => bring_to_front(app, ctx, &params).map(|()| JsValue::NULL),
        "closeDesign" => close_design(app, ctx, &params).map(|()| JsValue::NULL),
        "hold" => hold(app, &params).map(|()| JsValue::NULL),
        "compare" => compare(app, &params).map(text),
        "original" => original(app, ctx, &params).map(text),
        "placeImage" => place_image(app, &params, bytes).map(text),
        "layersIn" => layers_in(app, &params).map(text),
        "goTo" => go_to(app, &params).map(|()| JsValue::NULL),
        "image" => image(app, &params),
        _ => Err(format!("unknown method `{method}`")),
    }
}

fn leave_modes(app: &mut FigApp) {
    if app.session.ds().is_ok_and(|ds| ds.vector_edit.is_some()) {
        app.session.execute("vector.edit.end", &json!({})).ok();
    }
    if app.session.ds().is_ok_and(|ds| ds.text_edit.is_some()) {
        app.session.execute("text.edit.end", &json!({})).ok();
    }
    app.session.execute("text.endPreview", &json!({})).ok();
}

fn place_of(app: &FigApp, wanted: &Value) -> Result<usize, String> {
    app.session.docs.iter().position(|ds| *wanted == key(ds)).ok_or_else(|| "that design is closed".to_owned())
}

fn leave_start(app: &mut FigApp) {
    if let Some(presented) = app.ui.present_active.filter(|_| app.ui.present.is_some()) {
        tabs::close_present(app, presented);
    }
    app.ui.home = false;
}

fn bring_to_front(app: &mut FigApp, ctx: &egui::Context, params: &Value) -> Result<(), String> {
    let index = place_of(app, &params["document"])?;
    leave_start(app);
    control::handle(app, ctx, "engine.execute", &json!({"command": "doc.switch", "params": {"index": index}})).map(|_| ())
}

fn close_design(app: &mut FigApp, ctx: &egui::Context, params: &Value) -> Result<(), String> {
    let index = place_of(app, &params["document"])?;
    let force = params["stamp"].is_string();
    if force && params["stamp"] != stamp(app, &app.session.docs[index]) {
        return Err(CHANGED.to_owned());
    }
    control::handle(app, ctx, "engine.execute", &json!({"command": "file.close", "params": {"index": index, "force": force}})).map(|_| ())
}

fn branches_of<'a>(app: &'a FigApp, ds: &DocState) -> impl Iterator<Item = &'a DocState> {
    let main = ds.uid;
    app.session.docs.iter().filter(move |tab| tab.branch_of.as_ref().is_some_and(|(of, _)| *of == main))
}

fn written_by<'a>(app: &'a FigApp, ds: &'a DocState, params: &'a Value) -> impl Iterator<Item = &'a DocState> {
    let main = ds.branch_of.as_ref().map_or(ds.uid, |(of, _)| *of);
    let wanted = params["params"]["id"].as_str().or(ds.branch_of.as_ref().map(|(_, id)| id.as_str()));
    let writes = matches!(params["command"].as_str(), Some("branch.updateFromMain" | "branch.merge" | "branch.archive"));
    app.session.docs.iter().filter(move |tab| {
        writes && (tab.uid == main || tab.branch_of.as_ref().is_some_and(|(of, id)| *of == main && wanted == Some(id.as_str())))
    })
}

fn stamp(app: &FigApp, ds: &DocState) -> String {
    let own = |ds: &DocState| {
        let mut history = DefaultHasher::new();
        for version in &ds.versions {
            (&version.id, &version.name, &version.description).hash(&mut history);
        }
        for branch in &ds.branches {
            let open = branches_of(app, ds).any(|tab| tab.branch_of.as_ref().is_some_and(|(_, id)| *id == branch.id));
            let head = (!open).then_some(Arc::as_ptr(&branch.head));
            (&branch.id, &branch.name, format!("{:?}", branch.state), head).hash(&mut history);
        }
        format!("{}-{}-{:x}", key(ds), content(ds), history.finish())
    };
    std::iter::once(own(ds)).chain(branches_of(app, ds).map(own)).collect::<Vec<_>>().join(" ")
}

fn hold(app: &mut FigApp, params: &Value) -> Result<(), String> {
    let ds = app.session.docs.iter_mut().find(|ds| params["document"] == key(ds)).ok_or("that design is closed")?;
    ds.held = params["held"] == true;
    Ok(())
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

fn at_revision(ds: &DocState, revision: u64) -> Option<Arc<Document>> {
    if content(ds) == revision {
        return Some(ds.document_itself().clone());
    }
    let mut steps = ds.history.undo.iter().chain(&ds.history.redo);
    steps.find(|step| CONTENTS.with_borrow(|contents| contents.find(&step.doc)) == Some(revision)).map(|step| step.doc.clone())
}

fn named<'a>(app: &'a FigApp, wanted: &Value) -> Result<&'a DocState, String> {
    app.session.docs.iter().find(|ds| *wanted == key(ds)).ok_or_else(|| "that design is closed".to_owned())
}

fn runs_up_to(places: impl Iterator<Item = usize>) -> Vec<usize> {
    let mut ends: Vec<usize> = Vec::new();
    let length = |place| {
        let length = ends.partition_point(|end| *end < place);
        match ends.get_mut(length) {
            Some(end) => *end = place,
            None => ends.push(place),
        }
        length
    };
    places.map(length).collect()
}

fn reordered(before: &[NodeId], after: &[NodeId]) -> Vec<NodeId> {
    let places: HashMap<NodeId, usize> = before.iter().enumerate().map(|(place, id)| (*id, place)).collect();
    let kept: Vec<(NodeId, usize)> = after.iter().filter_map(|id| Some((*id, *places.get(id)?))).collect();
    let up_to = runs_up_to(kept.iter().map(|(_, place)| *place));
    let mut from = runs_up_to(kept.iter().rev().map(|(_, place)| before.len() - place));
    from.reverse();
    let longest = up_to.iter().max().copied().unwrap_or_default();
    let in_longest = |index: usize| up_to[index] + from[index] == longest;
    let mut choices = vec![0; longest + 1];
    (0..kept.len()).filter(|index| in_longest(*index)).for_each(|index| choices[up_to[index]] += 1);
    let moved = (0..kept.len()).filter(|index| !in_longest(*index) || choices[up_to[*index]] > 1);
    moved.map(|index| kept[index].0).collect()
}

fn compare(app: &FigApp, params: &Value) -> Result<Value, String> {
    let ds = named(app, &params["document"])?;
    let step = |key: &str| params[key].as_u64().and_then(|revision| at_revision(ds, revision)).ok_or("the editor no longer keeps that step");
    let (before, after) = (step("from")?, step("to")?);
    let touched: Vec<NodeId> = after.changed_ids(&before, usize::MAX).unwrap_or_default();
    let either = |id: NodeId| after.node(id).or_else(|| before.node(id));
    let page_of = |id: NodeId| after.page_of(id).or_else(|| before.page_of(id));
    let (pages, mut layers): (Vec<NodeId>, Vec<NodeId>) = touched.into_iter().partition(|id| either(*id).is_some_and(|node| node.is_page()));
    let moved = pages.iter().chain(&layers).filter_map(|page| Some(reordered(&before.node(*page)?.children, &after.node(*page)?.children))).flatten();
    let moved: Vec<NodeId> = moved.collect();
    let restacked: HashSet<NodeId> = moved.iter().copied().collect();
    let known: HashSet<NodeId> = layers.iter().copied().collect();
    layers.extend(moved.into_iter().filter(|id| !known.contains(id)));
    let outside: HashSet<NodeId> = layers.iter().flat_map(|id| [before.node(*id), after.node(*id)]).flatten().filter_map(|node| node.parent).collect();
    let added = |id: &NodeId| before.node(*id).is_none() && after.node(*id).is_some_and(|node| node.parent.is_none_or(|parent| before.node(parent).is_some() || after.node(parent).is_some_and(|parent| parent.is_page())));
    let reshaped = |id: NodeId| match (before.node(id), after.node(id)) {
        (Some(old), Some(new)) => (old.transform, old.width, old.height) != (new.transform, new.width, new.height),
        _ => true,
    };
    let changed = |id: &NodeId| {
        let (Some(old), Some(new)) = (before.node(*id), after.node(*id)) else { return false };
        if !outside.contains(id) || restacked.contains(id) {
            return true;
        }
        let mut same = Node { children: new.children.clone(), ..old.clone() };
        if old.children.iter().chain(&new.children).any(|child| reshaped(*child)) {
            let wraps = matches!(new.kind, NodeKind::Group | NodeKind::BooleanOp { .. });
            let fits = |sizing: Sizing| wraps || new.layout.is_some() && sizing != Sizing::Fixed;
            let placed = !new.child_layout.absolute && new.parent.and_then(|parent| after.node(parent)).is_some_and(|parent| parent.layout.is_some());
            if wraps || placed {
                same.transform = new.transform;
            }
            if fits(new.child_layout.sizing_h) {
                same.width = new.width;
            }
            if fits(new.child_layout.sizing_v) {
                same.height = new.height;
            }
        }
        same != *new
    };
    layers.retain(|id| !outside.contains(id) || either(*id).is_none() || reshaped(*id) || changed(id));
    let on_page = |page: NodeId| layers.iter().copied().filter(move |id| page_of(*id) == Some(page));
    let page = if on_page(ds.page).next().is_some() {
        Some(ds.page)
    } else {
        let other = layers.iter().find_map(|id| page_of(*id));
        other.or_else(|| pages.iter().copied().find(|page| *page == ds.page)).or_else(|| pages.first().copied())
    };
    let removed = |id: &NodeId| after.node(*id).is_none() && before.node(*id).is_some_and(|node| node.parent.is_none_or(|parent| after.node(parent).is_some()));
    let listed = |keep: &dyn Fn(&NodeId) -> bool| {
        let mut found: Vec<NodeId> = layers.iter().copied().filter(keep).collect();
        found.sort_by_key(|id| page_of(*id) != page);
        let layers: Vec<Value> = found.iter().take(MAX_LISTED).filter_map(|id| either(*id).map(|node| json!({"id": id, "name": node.name}))).collect();
        json!({"count": found.len(), "layers": layers})
    };
    let area = page.and_then(|page| {
        let painted = on_page(page).flat_map(|id| [before.world_render_bounds(id), after.world_render_bounds(id)]).flatten();
        let whole = [&before, &after].into_iter().filter_map(|doc| painted_bounds(doc, &doc.node(page)?.children));
        let seen = Rect::from_center_size((ds.view.cx, ds.view.cy), EMPTY_PAGE);
        painted.reduce(|all, bounds| all.union(bounds)).or_else(|| whole.reduce(|all, bounds| all.union(bounds))).or(Some(seen))
    });
    let on_picture = |keep: &dyn Fn(&NodeId) -> bool| page.into_iter().flat_map(on_page).filter(keep).take(MAX_LISTED).collect::<Vec<_>>();
    let shown = Some(on_picture(&added)).filter(|ids| !ids.is_empty()).unwrap_or_else(|| on_picture(&changed));
    Ok(json!({"page": page, "area": area.map(area_of), "added": listed(&added), "changed": listed(&changed), "removed": listed(&removed), "shown": shown}))
}

fn image(app: &FigApp, params: &Value) -> Result<JsValue, String> {
    let ds = if params["document"].is_null() { app.session.ds().map_err(|e| e.to_string())? } else { named(app, &params["document"])? };
    let doc = match params["revision"].as_u64() {
        Some(revision) => at_revision(ds, revision).ok_or("the editor no longer keeps that step")?,
        None => ds.document_itself().clone(),
    };
    let mut doc = doc.in_srgb();
    let layer = (!params["layer"].is_null()).then(|| id_of(&params["layer"]).ok_or("`layer` must be a layer id")).transpose()?;
    let page = match layer {
        Some(id) => doc.page_of(id).ok_or("that layer does not exist")?,
        None => id_of(&params["page"]).unwrap_or(ds.page),
    };
    let current = params["revision"].is_null() && page == ds.page;
    let alone = layer.or_else(|| ds.focused().filter(|_| current));
    unmask(&mut doc, alone);
    let area = match &params["area"] {
        area if !area.is_null() => read_area(area)?,
        _ => {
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

fn blank(ds: &DocState) -> bool {
    let doc = ds.document_itself();
    let mut fresh = Document::new(if is_board(doc) { "Untitled board" } else { "Untitled" });
    fresh.kind = doc.kind;
    for id in fresh.pages.clone() {
        let (Some(page), Some(own)) = (fresh.node_mut(id), doc.node(id)) else { continue };
        page.guid = own.guid;
        if let (NodeKind::Page { background, .. }, NodeKind::Page { background: chosen, .. }) = (&mut page.kind, &own.kind) {
            let usual = if is_board(doc) { *chosen == BOARD_PAGE } else { [Color::DEFAULT_PAGE, Color::DARK_PAGE].contains(chosen) };
            if !usual {
                return false;
            }
            background.clone_from(chosen);
        }
    }
    ds.path.is_none() && !ds.is_dirty() && fresh == **doc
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

fn is_image(paint: &Paint) -> bool {
    matches!(paint.kind, PaintKind::Image(_))
}

fn covering(wide: f64, tall: f64, [x, y, width, height]: [f64; 4]) -> [f64; 4] {
    let scale = (width / wide).max(height / tall);
    let (across, down) = (wide * scale, tall * scale);
    [x + (width - across) / 2.0, y + (height - down) / 2.0, across, down]
}

fn on_top(doc: &Document, parent: &Node) -> Option<usize> {
    if parent.layout.as_ref().is_some_and(|layout| layout.reverse_z) {
        return Some(0);
    }
    let last = doc.paint_runs(parent).pop().and_then(|run| doc.node(*parent.children.get(run.start)?));
    (parent.is_page() || !last.is_some_and(|first| first.is_mask && first.visible)).then_some(parent.children.len())
}

fn takes_pictures(doc: &Document, node: &Node) -> bool {
    let blurs_behind = node.effects.iter().filter(|effect| effect.visible).all(|effect| matches!(effect.kind, EffectKind::BackgroundBlur(_)));
    let solid = node.opacity >= 1.0 && matches!(node.blend, BlendMode::Normal | BlendMode::PassThrough);
    node.kind == NodeKind::Frame && !node.is_board_atom() && !node.locked && !node.is_mask && solid && (blurs_behind || outline_caster(doc, node).is_some())
}

fn holder(doc: &Document, page: NodeId, area: Rect) -> Option<(NodeId, usize)> {
    let covers = |id: NodeId| {
        let world = doc.world_transform(id);
        let edge = doc.node(id).filter(|node| node.has_visible_stroke() && node.stroke.align != StrokeAlign::Outside).map_or(0.0, |node| {
            let weight = node.stroke.sides.map_or(node.stroke.weight, |sides| sides.into_iter().fold(0.0, f64::max));
            weight * world.determinant().abs().sqrt()
        });
        let area = area.inset(edge);
        let within = |node: &Node| node.local_rect().inflate(1e-6, 1e-6).contains_rect(box_around(area, world.inverse()));
        let inner = area.inset(-1e-3 * area.width().min(area.height()));
        let encloses = |path: BezPath| path.winding(inner.center()) != 0 && !path.segments().any(|part| cuts_through(part, inner));
        doc.node(id).is_some_and(|node| node.visible && world.determinant().is_normal() && within(node) && outline(doc, node).is_some_and(encloses))
    };
    let crosses = |id: NodeId| {
        let shown = doc.node(id).is_some_and(|node| node.visible && node.opacity > 0.0);
        let blur = doc.subtree(id).into_iter().filter_map(|id| doc.node(id)).flat_map(|node| &node.effects).map(Effect::backdrop_radius).fold(0.0, f64::max);
        let reach = if blur > 0.0 { blur * 1.5 + 3.0 } else { 0.0 };
        let shared = figcraft_render::paint_bounds(doc, id).filter(|_| shown).map(|bounds| bounds.inflate(reach, reach).intersect(area));
        shared.is_some_and(|shared| shared.width() > 1e-6 && shared.height() > 1e-6)
    };
    let tiled: HashSet<NodeId> = doc.nodes().flat_map(pattern_sources_of).collect();
    let mut found = None;
    let mut inside = doc.node(page);
    while let Some(parent) = inside {
        found = on_top(doc, parent).map(|index| (parent.id, index)).or(found);
        let runs = runs(doc, parent).into_iter().map(|run| parent.children.get(run).unwrap_or_default());
        let topmost = runs.filter_map(|run| Some((*run.iter().rfind(|id| crosses(**id))?, run.len() == 1))).last();
        inside = topmost.filter(|(id, alone)| *alone && covers(*id) && !tiled.contains(id)).and_then(|(id, _)| doc.node(id)).filter(|node| takes_pictures(doc, node));
    }
    found
}

fn picture_of(node: &Node) -> Option<usize> {
    node.fills.iter().rposition(|fill| fill.visible && is_image(fill))
}

fn original(app: &mut FigApp, ctx: &egui::Context, params: &Value) -> Result<Value, String> {
    let id = id_of(&params["layer"]).ok_or("`layer` must be a layer id")?;
    let ds = app.session.ds().map_err(|e| e.to_string())?;
    let index = ds.document_itself().node(id).and_then(picture_of).ok_or("that layer has no picture")?;
    control::handle(app, ctx, "engine.execute", &json!({"command": "image.data", "params": {"ids": [id], "index": index}}))
}

fn into_layer(doc: &Document, base: &Document, id: NodeId, hash: &str, (wide, tall): (f64, f64), data: Value) -> Result<Vec<Value>, String> {
    let node = doc.node(id).ok_or("that layer does not exist")?;
    let Some(index) = picture_of(node) else {
        return Ok(vec![json!({"command": "image.place", "params": {"target": id, "data": data, "mode": "fill"}})]);
    };
    let mut steps = vec![json!({"command": "image.replace", "params": {"ids": [id], "index": index, "data": data}})];
    let mut fills = node.fills.clone();
    let base = if base.node(id).is_some() { base } else { doc };
    let first = base.node(id).and_then(|node| match &node.fills[picture_of(node)?].kind {
        PaintKind::Image(image) => Some((image.crop?, image.image.clone())),
        _ => None,
    });
    if let PaintKind::Image(image) = &mut fills[index].kind
        && let Some((crop, picture)) = first
        && let Some(old) = base.images.get(&picture)
    {
        let shape = |(wide, tall): (f64, f64)| wide / tall;
        let change = shape(image.rotated_size(wide, tall)) / shape(image.rotated_size(f64::from(old.width), f64::from(old.height)));
        let (across, down) = (change.recip().min(1.0), change.min(1.0));
        let [a, b, c, d, e, f] = crop;
        image.crop = Some([a * across, b * down, c * across, d * down, (e - 0.5) * across + 0.5, (f - 0.5) * down + 0.5]);
        image.image = hash.to_owned();
        image.rendition = None;
        steps.push(json!({"command": "node.set", "params": {"ids": [id], "fills": fills}}));
    }
    Ok(steps)
}

fn into_area(doc: &Document, page: NodeId, area: [f64; 4], covers: [f64; 4], hash: &str, (wide, tall): (f64, f64), name: &Value, data: Value, replaced: Option<(NodeId, usize)>) -> Result<Vec<Value>, String> {
    let [x, y, width, height] = area;
    let [left, top, across, down] = covering(wide, tall, covers);
    let crop = [width / across, 0.0, 0.0, height / down, (x - left) / across, (y - top) / down];
    let mut paint = Paint::image(hash.to_owned(), ImageScaleMode::Crop);
    if let PaintKind::Image(image) = &mut paint.kind {
        image.crop = Some(crop);
    }
    if let Some((id, index)) = replaced {
        let replace = json!({"command": "image.replace", "params": {"ids": [id], "index": index, "data": data}});
        return Ok(vec![replace, json!({"command": "node.set", "params": {"ids": [id], "fills": [paint]}})]);
    }
    let (parent, index) = holder(doc, page, Rect::new(x, y, x + width, y + height)).ok_or(MASKED)?;
    let layer = json!({"$ref": "picture"});
    let place = json!({"x": x, "y": y, "width": width, "height": height, "parent": page, "name": name, "data": data});
    let mut steps = vec![
        json!({"command": "image.place", "as": "picture", "params": place}),
        json!({"command": "node.set", "params": {"ids": [layer], "fills": [paint]}}),
    ];
    if parent != page {
        if doc.node(parent).is_some_and(|node| node.layout.is_some()) {
            steps.push(json!({"command": "node.set", "params": {"ids": [layer], "absolute": true}}));
        }
        steps.push(json!({"command": "node.reparent", "params": {"ids": [layer], "parent": parent, "index": index}}));
    }
    Ok(steps)
}

fn place_image(app: &mut FigApp, params: &Value, bytes: &[u8]) -> Result<Value, String> {
    let (wide, tall) = figcraft_render::images::dimensions(bytes).ok_or("that picture cannot be read")?;
    let size = (f64::from(wide), f64::from(tall));
    let ds = app.session.ds().map_err(|e| e.to_string())?;
    let doc = ds.document_itself();
    let hash = figcraft_format::image_hash(bytes);
    let data: Value = base64::engine::general_purpose::STANDARD.encode(bytes).into();
    let name = if params["name"].is_string() { params["name"].clone() } else { "Picture".into() };
    let earlier = &params["replaces"];
    let replaced = id_of(&earlier["layer"]).map(|id| Ok::<_, String>((id, doc.node(id).ok_or(ALTERED)?))).transpose()?;
    let base = earlier["base"].as_u64().and_then(|revision| at_revision(ds, revision));
    if let Some((id, node)) = replaced {
        let placed = earlier["revision"].as_u64().and_then(|revision| at_revision(ds, revision));
        let same = placed.is_some_and(|placed| placed.node(id) == Some(node) && placed.world_transform(id) == doc.world_transform(id));
        if !same || (params["layer"].is_null() && doc.page_of(id) != Some(ds.page)) {
            return Err(ALTERED.to_owned());
        }
    }
    let replaced = replaced.and_then(|(id, node)| Some((id, picture_of(node)?)));
    let target = id_of(&params["layer"]).or(replaced.map(|(id, _)| id));
    if params["layer"].is_null() && ds.focused().is_some() {
        return Err(UNFOCUS.to_owned());
    }
    let steps = if !params["layer"].is_null() {
        let id = id_of(&params["layer"]).ok_or("`layer` must be a layer id")?;
        into_layer(doc, base.as_deref().unwrap_or(doc), id, &hash, size, data)?
    } else if !params["area"].is_null() {
        let area = read_area(&params["area"])?;
        let covers = if params["covers"].is_null() { area } else { read_area(&params["covers"])? };
        if !(area[2] > 0.0 && area[3] > 0.0 && covers[2] > 0.0 && covers[3] > 0.0) {
            return Err("the area is empty".to_owned());
        }
        into_area(doc, ds.page, area, covers, &hash, size, &name, data, replaced)?
    } else {
        doc.node(ds.page).and_then(|page| on_top(doc, page)).ok_or(MASKED)?;
        let canvas = app.canvas.rect;
        let room = |side: f32| f64::from(side) * 0.8 / ds.view.zoom;
        let scale = (room(canvas.width()) / size.0).min(room(canvas.height()) / size.1).min(1.0);
        let (width, height) = ((size.0 * scale).round().max(1.0), (size.1 * scale).round().max(1.0));
        let (x, y) = ((ds.view.cx - width / 2.0).round(), (ds.view.cy - height / 2.0).round());
        vec![json!({"command": "image.place", "params": {"x": x, "y": y, "width": width, "height": height, "name": name, "data": data}})]
    };
    app.session.execute("command.batch", &json!({"label": "Place a picture", "commands": steps})).map_err(|e| e.to_string())?;
    let layers = target.map_or_else(|| app.session.selection().to_vec(), |id| vec![id]);
    let doc = app.session.ds().map_err(|e| e.to_string())?.document_itself();
    let bounds = doc.bounds_of(&layers).map(area_of);
    let within: Vec<NodeId> = layers.iter().flat_map(|id| doc.ancestors(*id)).collect();
    Ok(json!({"width": wide, "height": tall, "layers": layers, "within": within, "area": bounds, "hash": hash}))
}

fn covered(app: &FigApp, ctx: &egui::Context, ds: &DocState) -> bool {
    let ui = &app.ui;
    let menu = ui.main_menu || ui.context_menu.is_some() || ui.tool_flyout.is_some() || ui.palette.is_some() || ui.picker.is_some() || egui::Popup::is_any_open(ctx);
    let posed = ds.preview.is_some() || ds.text_preview.is_some() || ui.motion_open;
    app.canvas_covered() || menu || posed || ui.preview.is_some() || ui.crop.is_some() || ds.view.ui_hidden
}

fn working(app: &FigApp, ctx: &egui::Context, ds: &DocState) -> bool {
    ds.text_edit.is_some() || ds.vector_edit.is_some() || busy(app) || ctx.input(|input| input.pointer.any_down())
}

fn box_around(area: Rect, transform: Affine) -> Rect {
    let corners = [(area.x0, area.y0), (area.x1, area.y0), (area.x1, area.y1), (area.x0, area.y1)].map(|corner| transform * Point::from(corner));
    corners.into_iter().fold(Rect::from_points(corners[0], corners[0]), |bounds, corner| bounds.union_pt(corner))
}

fn overlap(a: Rect, b: Rect) -> bool {
    a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0
}

fn cuts_through(part: PathSeg, area: Rect) -> bool {
    let corners = [(area.x0, area.y0), (area.x1, area.y0), (area.x1, area.y1), (area.x0, area.y1)].map(Point::from);
    let edges = [0, 1, 2, 3].map(|at| Line::new(corners[at], corners[(at + 1) % 4]));
    area.contains(part.start()) || area.contains(part.end()) || edges.iter().any(|edge| !part.intersect_line(*edge).is_empty())
}

fn touches(path: &BezPath, area: Rect) -> bool {
    path.segments().any(|part| cuts_through(part, area)) || path.winding(Point::new(area.x0, area.y0)) != 0
}

fn outline(doc: &Document, node: &Node) -> Option<BezPath> {
    shape_path(node).map(|path| doc.world_transform(node.id) * path)
}

fn shown_by(doc: &Document, mask: &Node, area: Rect) -> Option<Rect> {
    let shows = mask.mask_type == MaskType::Vector || mask.opacity > 0.0 && (!mask.children.is_empty() || !mask.draws_nothing());
    let spills = |node: &Node| node.has_visible_stroke() || node.effects.iter().any(|effect| effect.visible);
    if mask.mask_type != MaskType::Vector && doc.subtree(mask.id).into_iter().filter_map(|id| doc.node(id)).any(|node| node.id != mask.id || spills(node) || matches!(node.kind, NodeKind::Text(_))) {
        let bounds = figcraft_render::paint_bounds(doc, mask.id).filter(|bounds| shows && overlap(*bounds, area))?;
        return Some(bounds.intersect(area));
    }
    let world = doc.world_transform(mask.id);
    let path = figcraft_render::subtree_outline(doc, mask, 0).filter(|_| shows).map(|(path, _)| world * path)?;
    let bounds = path.bounding_box();
    (overlap(bounds, area) && touches(&path, area)).then(|| bounds.intersect(area))
}

fn in_copies(doc: &Document, node: &Node, area: Rect) -> Vec<Rect> {
    let world = doc.world_transform(node.id);
    if doc.shown_repeat(node).is_none() || !world.determinant().is_normal() {
        return vec![area];
    }
    let Some(own) = node.children.iter().filter_map(|id| figcraft_render::paint_bounds(doc, *id)).reduce(|a, b| a.union(b)) else { return Vec::new() };
    let mut parts = Vec::new();
    each_repeat(doc, node, |copy| {
        if copy.determinant().is_normal() {
            parts.push(box_around(area, world * copy.inverse() * world.inverse()));
        }
    });
    parts.retain(|part| overlap(*part, own));
    let whole = parts.iter().copied().find(|part| part.contains_rect(own));
    whole.map_or(parts, |part| vec![part])
}

fn runs(doc: &Document, parent: &Node) -> Vec<std::ops::Range<usize>> {
    if parent.is_page() { (0..parent.children.len()).map(|index| index..index + 1).collect() } else { doc.paint_runs(parent) }
}

fn touched(doc: &Document, page: NodeId, area: Rect) -> Vec<NodeId> {
    let mut found = Vec::new();
    let mut seen = HashSet::new();
    let mut waiting = vec![(page, area)];
    let mut room = MAX_COPIED;
    while let Some((id, area)) = waiting.pop() {
        let Some(node) = doc.node(id).filter(|node| node.visible) else { continue };
        let mut inside = area;
        if id != page {
            let reach = node.outline_reach();
            let (shape, world) = (node.local_rect().inflate(reach, reach), doc.world_transform(id));
            let turned = world.determinant().is_normal().then(|| box_around(area, world.inverse()));
            let nominal = overlap(box_around(shape, world), area) && turned.is_none_or(|area| overlap(shape, area));
            let spills = matches!(node.kind, NodeKind::Text { .. }) || node.effects.iter().any(|effect| effect.visible) || doc.shown_repeat(node).is_some();
            let meets = nominal || spills && figcraft_render::paint_bounds(doc, id).is_some_and(|bounds| overlap(bounds, area));
            if meets && seen.insert(id) {
                found.push(id);
            }
            if node.clip && node.kind.is_frame_like() {
                let content = box_around(node.local_rect(), world);
                if !overlap(content, area) || outline(doc, node).is_some_and(|path| !touches(&path, area)) {
                    continue;
                }
                inside = content.intersect(area);
            }
        }
        if node.hides_contents() {
            continue;
        }
        let mut parts = in_copies(doc, node, inside);
        if parts.len() > 1 {
            let copied = parts.len().saturating_mul(doc.subtree(id).len());
            if copied > room {
                parts = parts.into_iter().reduce(|a, b| a.union(b)).into_iter().collect();
            } else {
                room -= copied;
            }
        }
        let mut children = Vec::new();
        for inside in parts {
            for run in runs(doc, node) {
                let ids = node.children.get(run).unwrap_or_default();
                let mask = ids.first().and_then(|id| doc.node(*id)).filter(|first| first.is_mask && first.visible);
                let part = mask.map_or(Some(inside), |mask| shown_by(doc, mask, inside));
                children.extend(ids.iter().filter_map(|id| if mask.is_some_and(|mask| mask.id == *id) { Some((*id, inside)) } else { Some((*id, part?)) }));
            }
        }
        waiting.extend(children.into_iter().rev());
    }
    found
}

fn layers_in(app: &FigApp, params: &Value) -> Result<Value, String> {
    let ds = app.session.ds().map_err(|e| e.to_string())?;
    let doc = ds.document_itself();
    let [x, y, width, height] = read_area(&params["area"])?;
    let found = touched(doc, ds.page, Rect::new(x, y, x + width, y + height));
    let listed: Vec<Value> = found.iter().rev().take(MAX_LISTED).filter_map(|id| layer(doc, *id)).collect();
    Ok(json!({"count": found.len(), "layers": listed}))
}

fn read_area(value: &Value) -> Result<[f64; 4], String> {
    let numbers: Vec<f64> = value.as_array().into_iter().flatten().filter_map(Value::as_f64).collect();
    numbers.try_into().map_err(|_| "`area` needs four numbers".to_owned())
}

fn area_of(bounds: Rect) -> [f64; 4] {
    [bounds.x0, bounds.y0, bounds.width(), bounds.height()]
}

fn help(canvas: egui::Rect, toolbar: f32) -> egui::Rect {
    egui::Rect::from_min_max(egui::pos2(canvas.max.x - 48.0, canvas.max.y - toolbar - 48.0), egui::pos2(canvas.max.x - 16.0, canvas.max.y - 16.0))
}

fn draws(app: &FigApp, ds: &DocState) -> bool {
    ds.vector_edit.is_some() || app.canvas.placing.is_some() || !matches!(app.session.tool.tool, ToolId::Move | ToolId::Hand)
}

fn floating(app: &FigApp, ctx: &egui::Context, bottom: f32, points: f64) -> Vec<[f64; 4]> {
    let toast = app.ui.toast.is_some().then(|| egui::Id::unique("toast"));
    let open = |layer: &egui::LayerId| Some(layer.id) == toast || !matches!(layer.order, egui::Order::Background | egui::Order::Tooltip);
    let areas: Vec<_> = ctx.memory(|memory| memory.areas().visible_layer_ids().into_iter().filter(open).filter_map(|layer| memory.area_rect(layer.id)).collect());
    let mut panels: Vec<_> = areas
        .into_iter()
        .chain([help(app.canvas.rect, bottom)])
        .filter(|area| area.is_positive() && area.intersects(app.canvas.rect))
        .map(|area| [area.min.x, area.min.y, area.max.x, area.max.y].map(|side| f64::from(side) * points))
        .collect();
    panels.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    panels
}

fn state(app: &FigApp, ctx: &egui::Context) -> Value {
    let docs = &app.session.docs;
    CONTENTS.with_borrow_mut(|contents| contents.current.retain(|uid, _| docs.iter().any(|ds| ds.uid == *uid)));
    let unsaved = docs.iter().filter(|ds| ds.is_dirty()).map(|ds| ds.document_itself().name.as_str()).collect::<Vec<_>>();
    let Ok(ds) = app.session.ds() else {
        return json!({"document": null, "unsaved": unsaved, "closed": app.ui.quit, "home": away(app), "covered": true});
    };
    let doc = ds.document_itself();
    let points = f64::from(ctx.zoom_factor());
    let canvas = app.canvas.rect;
    let ruler = if ds.view.rulers_shown() { RULER } else { 0.0 };
    let bottom = ds.view.bottom_inset as f32;
    let clear = [canvas.min.x + ruler, canvas.min.y + ruler, canvas.max.x, canvas.max.y - bottom].map(|side| f64::from(side) * points);
    let canvas = [canvas.min.x, canvas.min.y, canvas.max.x, canvas.max.y].map(|side| f64::from(side) * points);
    exact(json!({
        "covered": covered(app, ctx, ds),
        "focused": ds.focused(),
        "drawing": draws(app, ds),
        "board": is_board(doc),
        "floating": floating(app, ctx, bottom, points),
        "working": working(app, ctx, ds),
        "typing": ctx.text_edit_focused(),
        "unsaved": unsaved,
        "closed": app.ui.quit,
        "home": away(app) || ds.preview.is_some(),
        "view": {
            "x": ds.view.cx,
            "y": ds.view.cy,
            "zoom": ds.view.zoom * points,
            "canvas": canvas,
            "clear": clear,
        },
        "document": {
            "key": key(ds),
            "position": position(ds),
            "identity": identity(doc, ds.page, &ds.selection),
            "pageIdentity": identity(doc, ds.page, &[]),
            "name": doc.name,
            "path": ds.path,
            "dirty": ds.is_dirty(),
            "blank": blank(ds),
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
