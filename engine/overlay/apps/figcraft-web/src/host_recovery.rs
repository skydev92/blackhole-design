use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine as _;
use figcraft_engine::branches::{needs_copy, recovery_copy, recovery_file, stamp};
use figcraft_engine::doc::Document;
use figcraft_engine::{DocState, Session};
use figcraft_format::{Branch, Version, join_images_beside, save_bytes_images_beside};
use js_sys::Uint8Array;
use serde_json::{Value, json};
use wasm_bindgen::JsValue;
use wasm_bindgen_futures::spawn_local;

use crate::host_files::{ask, call, list, rest, tell};

const FIRST_COPY_MS: f64 = 2000.0;
const BETWEEN_COPIES_MS: f64 = 10_000.0;
const TRUST_AFTER_MS: f64 = 5_000.0;
const PIECE: usize = 4 << 20;

struct Latest {
    stamp: Vec<u64>,
    doc: Arc<Document>,
    versions: Vec<Version>,
    branches: Vec<Branch>,
    info: String,
}

impl Latest {
    fn of(session: &Session, ds: &DocState) -> Self {
        let (doc, versions, branches) = recovery_copy(session, ds);
        let info = json!({"name": doc.name, "file": recovery_file(ds)}).to_string();
        Self { stamp: stamp(session, ds), doc, versions, branches, info }
    }
}

struct Copy {
    key: String,
    due: f64,
    latest: Latest,
    copied: Vec<u64>,
    writing: bool,
    undrawn: u8,
    trusted_at: f64,
    stored: HashSet<String>,
}

thread_local! {
    static COPIES: RefCell<HashMap<u64, Copy>> = RefCell::default();
    static STARTED: u64 = js_sys::Date::now() as u64;
    static NEXT: Cell<u32> = const { Cell::new(0) };
    static HALTED: Cell<bool> = const { Cell::new(false) };
    static FAILING: Cell<bool> = const { Cell::new(false) };
    static UNTOLD: Cell<bool> = const { Cell::new(false) };
}

struct Piece {
    path: String,
    bytes: Uint8Array,
    start: usize,
    last: bool,
}

struct Bundle {
    archive: Vec<u8>,
    images: Vec<(String, Arc<Vec<u8>>)>,
    kept: Vec<String>,
}

impl Bundle {
    fn of(latest: &Latest, stored: &HashSet<String>) -> Result<Self, String> {
        let copy = save_bytes_images_beside(&latest.doc, &latest.versions, &latest.branches).map_err(|e| e.to_string())?;
        let kept = copy.images.keys().cloned().collect();
        let images = copy.images.iter().filter(|(hash, _)| !stored.contains(*hash)).filter_map(|(hash, image)| Some((hash.clone(), image.bytes()?))).collect();
        Ok(Self { archive: copy.archive, images, kept })
    }

    fn pieces(&self) -> impl Iterator<Item = Piece> {
        self.images.iter().flat_map(|(hash, bytes)| {
            (0..bytes.len().max(1)).step_by(PIECE).map(move |start| {
                let end = bytes.len().min(start + PIECE);
                Piece { path: hash.clone(), bytes: Uint8Array::from(&bytes[start..end]), start, last: end == bytes.len() }
            })
        })
    }

    fn document(&self, key: &str, info: &str) -> [JsValue; 4] {
        let archive = Uint8Array::from(self.archive.as_slice());
        [key.into(), info.into(), archive.into(), list(self.kept.iter().map(String::as_str))]
    }

    async fn store(&self, uid: u64, key: &str, info: &str) -> std::io::Result<bool> {
        for piece in self.pieces() {
            rest().await;
            if !is_current(uid, key) {
                return Ok(false);
            }
            ask("storeRecovery", &piece.of(key)).await?;
        }
        rest().await;
        if !is_current(uid, key) {
            return Ok(false);
        }
        ask("saveRecovery", &self.document(key, info)).await.map(|_| true)
    }

    fn store_now(&self, key: &str, info: &str) -> std::io::Result<()> {
        for piece in self.pieces() {
            call("storeRecoveryNow", &piece.of(key))?;
        }
        call("saveRecoveryNow", &self.document(key, info)).map(|_| ())
    }
}

impl Piece {
    fn of(self, key: &str) -> [JsValue; 5] {
        [key.into(), self.path.into(), self.bytes.into(), self.start.into(), self.last.into()]
    }
}

fn new_key() -> String {
    let next = NEXT.with(|next| next.replace(next.get() + 1));
    format!("{}-{next}", STARTED.with(|started| *started))
}

fn is_current(uid: u64, key: &str) -> bool {
    !HALTED.with(Cell::get) && COPIES.with_borrow(|copies| copies.get(&uid).is_some_and(|copy| copy.key == key))
}

pub fn just_failed() -> bool {
    UNTOLD.take()
}

pub fn follow(session: &Session, ctx: &egui::Context) {
    let now = js_sys::Date::now();
    let dragging = ctx.input(|input| input.pointer.any_down());
    COPIES.with_borrow_mut(|copies| {
        copies.retain(|uid, copy| {
            let needed = session.docs.iter().any(|ds| ds.uid == *uid && needs_copy(session, ds));
            if !needed {
                tell("discardRecovery", &[copy.key.as_str().into()]);
            }
            needed
        });
        for ds in session.docs.iter().filter(|ds| needs_copy(session, ds)) {
            let copy = copies.entry(ds.uid).or_insert_with(|| Copy {
                key: new_key(),
                due: now + FIRST_COPY_MS,
                latest: Latest::of(session, ds),
                copied: Vec::new(),
                writing: false,
                undrawn: 0,
                trusted_at: 0.0,
                stored: HashSet::new(),
            });
            if copy.undrawn > 0 {
                copy.undrawn -= 1;
                ctx.request_repaint();
                if copy.undrawn == 0 {
                    copy.trusted_at = now + TRUST_AFTER_MS;
                }
            } else if copy.trusted_at > now {
                ctx.request_repaint_after(Duration::from_millis((copy.trusted_at - now) as u64 + 1));
            } else if copy.trusted_at > 0.0 {
                copy.trusted_at = 0.0;
                tell("keepRecovery", &[copy.key.as_str().into()]);
            }
            if copy.latest.stamp != stamp(session, ds) {
                copy.latest = Latest::of(session, ds);
            }
            if copy.writing || copy.copied == copy.latest.stamp {
                continue;
            }
            if now < copy.due || dragging {
                ctx.request_repaint_after(Duration::from_millis((copy.due - now).max(FIRST_COPY_MS / 4.0) as u64));
                continue;
            }
            copy.writing = true;
            spawn_local(write(ds.uid, copy.key.clone(), ctx.clone()));
        }
    });
}

async fn write(uid: u64, key: String, ctx: egui::Context) {
    let made = COPIES.with_borrow(|copies| {
        let copy = copies.get(&uid).filter(|copy| copy.key == key)?;
        Some((copy.latest.stamp.clone(), copy.latest.info.clone(), Bundle::of(&copy.latest, &copy.stored)))
    });
    let Some((stamp, info, bundle)) = made else { return };
    let stored = match &bundle {
        Ok(bundle) => bundle.store(uid, &key, &info).await.map_err(|error| error.to_string()),
        Err(error) => Err(error.clone()),
    };
    let copied = match (stored, bundle) {
        (Ok(true), Ok(bundle)) => {
            FAILING.set(false);
            Some((stamp, bundle.kept))
        }
        (Err(error), _) => {
            log::error!("the recovery copy could not be made: {error}");
            if !FAILING.replace(true) {
                UNTOLD.set(true);
            }
            None
        }
        _ => return,
    };
    COPIES.with_borrow_mut(|copies| {
        let Some(copy) = copies.get_mut(&uid).filter(|copy| copy.key == key) else { return };
        copy.writing = false;
        copy.due = js_sys::Date::now() + BETWEEN_COPIES_MS;
        (copy.copied, copy.stored) = match copied {
            Some((stamp, kept)) => (stamp, kept.into_iter().collect()),
            None => (Vec::new(), HashSet::new()),
        };
    });
    ctx.request_repaint();
}

pub fn keep_all() -> (usize, usize) {
    HALTED.with(|halted| halted.set(true));
    COPIES.with(|copies| {
        let Ok(copies) = copies.try_borrow() else { return (0, 0) };
        let kept = copies.values().filter(|copy| {
            if !copy.writing && copy.copied == copy.latest.stamp {
                return true;
            }
            let nothing = HashSet::new();
            let Ok(bundle) = Bundle::of(&copy.latest, if copy.writing { &nothing } else { &copy.stored }) else { return false };
            bundle.store_now(&copy.key, &copy.latest.info).is_ok()
        });
        (copies.len(), kept.count())
    })
}

pub fn reopen(session: &mut Session) -> usize {
    let listed = call("listRecovery", &[]).ok().and_then(|list| list.as_string()).and_then(|list| serde_json::from_str::<Vec<Value>>(&list).ok());
    let mut opened = 0;
    for entry in listed.unwrap_or_default() {
        match (reopen_one(session, &entry), entry["key"].as_str()) {
            (Some(()), _) => opened += 1,
            (None, Some(key)) => tell("failRecovery", &[key.into()]),
            (None, None) => {}
        }
    }
    opened
}

fn reopen_one(session: &mut Session, entry: &Value) -> Option<()> {
    let key = entry["key"].as_str()?;
    let read = |path: &str| call("readRecovery", &[key.into(), path.into()]).ok().map(|bytes| Uint8Array::new(&bytes).to_vec());
    let archive = read("document.figcraft")?;
    let mut whole = Cursor::new(Vec::new());
    let (archive, complete) = match join_images_beside(Cursor::new(&archive), read, &mut whole) {
        Ok(Some(missing)) => (whole.into_inner(), missing.is_empty()),
        Ok(None) => (archive, true),
        Err(error) => {
            log::error!("a recovery copy could not be read: {error}");
            return None;
        }
    };
    if !complete {
        tell("tellIncomplete", &[key.into()]);
    }
    let mut lines = entry["file"].as_str().filter(|_| complete).unwrap_or_default().lines();
    let params = json!({"data": base64::engine::general_purpose::STANDARD.encode(archive), "file": lines.next(), "stamp": lines.next()});
    let opened = session.execute("file.recover", &params).map_err(|error| log::error!("a recovery copy could not be opened: {error}")).ok()?;
    let ds = session.docs.get(opened["index"].as_u64()? as usize)?;
    let latest = Latest::of(session, ds);
    let copy = Copy { key: key.to_owned(), due: 0.0, copied: latest.stamp.clone(), latest, writing: false, undrawn: 2, trusted_at: 0.0, stored: HashSet::new() };
    COPIES.with_borrow_mut(|copies| copies.insert(ds.uid, copy));
    Some(())
}
