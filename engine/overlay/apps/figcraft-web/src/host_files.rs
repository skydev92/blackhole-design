use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use figcraft_engine::Session;
use figcraft_engine::file_access::{HostFiles, HostStat};
use js_sys::{Array, Function, Promise, Reflect, Uint8Array};
use wasm_bindgen::{JsCast as _, JsValue};
use wasm_bindgen_futures::JsFuture;

const REST_MS: i32 = 8;

pub fn install() {
    figcraft_engine::file_access::install_host(HostFiles {
        read: |path, max| bytes_of(call("read", &[text(path), (max as f64).into(), job()])?),
        library: |path, max| bytes_of(call("readLibrary", &[text(path), (max as f64).into(), job()])?),
        now: || SystemTime::UNIX_EPOCH + Duration::from_millis(js_sys::Date::now() as u64),
        write: |path, bytes, was| {
            let was = was.map(|(len, modified)| list_of([len as f64, millis(modified)])).unwrap_or(JsValue::NULL);
            call("write", &[text(path), Uint8Array::from(bytes).into(), was, job()]).map(|written| stat_of(&written))
        },
        stat: |path| {
            call("stat", &[text(path), job()]).map(|stat| stat_of(&stat))
        },
    });
}

pub fn during<T>(job: JsValue, work: impl FnOnce() -> T) -> T {
    let before = JOB.replace(job);
    let done = work();
    JOB.set(before);
    done
}

fn job() -> JsValue {
    JOB.with_borrow(JsValue::clone)
}

fn bytes_of(reply: JsValue) -> std::io::Result<Vec<u8>> {
    Ok(Uint8Array::new(&reply).to_vec())
}

fn stat_of(stat: &JsValue) -> HostStat {
    let number = |key: &str| field(stat, key).as_f64().unwrap_or_default();
    let time = |key: &str| SystemTime::UNIX_EPOCH + Duration::from_millis(number(key) as u64);
    HostStat { len: number("size") as u64, modified: time("modified"), created: time("created") }
}

thread_local! {
    static JOB: RefCell<JsValue> = const { RefCell::new(JsValue::UNDEFINED) };
    static RECENTS: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

pub fn restore_recents(session: &mut Session) {
    session.prefs.recent_files = call("recents", &[]).map(strings).unwrap_or_default();
    RECENTS.set(session.prefs.recent_files.clone());
}

pub fn follow_recents(session: &Session) {
    let recents = &session.prefs.recent_files;
    if RECENTS.with_borrow(|kept| kept != recents) {
        RECENTS.set(recents.clone());
        tell("keepRecents", &[list(recents.iter().map(String::as_str))]);
    }
}

pub fn reveal(path: &Path) {
    tell("reveal", &[text(path)]);
}

pub async fn pick_open(extensions: Vec<String>, many: bool) -> Option<Vec<PathBuf>> {
    let paths = settled("pickOpen", &[list(extensions.iter().map(String::as_str)), many.into()]).await?;
    Some(strings(paths).into_iter().map(PathBuf::from).collect::<Vec<_>>()).filter(|paths| !paths.is_empty())
}

pub async fn pick_save(name: String, extensions: Vec<String>) -> Option<PathBuf> {
    let path = settled("pickSave", &[name.into(), list(extensions.iter().map(String::as_str))]).await?;
    path.as_string().map(PathBuf::from)
}

pub async fn pick_folder() -> Option<PathBuf> {
    settled("pickFolder", &[]).await?.as_string().map(PathBuf::from)
}

pub async fn rest() {
    let Some(window) = web_sys::window() else { return };
    let promise = Promise::new(&mut |resolve, _| {
        window.set_timeout_with_callback_and_timeout_and_arguments_0(&resolve, REST_MS).ok();
    });
    JsFuture::from(promise).await.ok();
}

pub fn list<'a>(items: impl Iterator<Item = &'a str>) -> JsValue {
    items.map(JsValue::from_str).collect::<Array>().into()
}

fn list_of(numbers: [f64; 2]) -> JsValue {
    numbers.map(JsValue::from_f64).iter().collect::<Array>().into()
}

fn millis(time: SystemTime) -> f64 {
    time.duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis() as f64
}

fn strings(value: JsValue) -> Vec<String> {
    value.dyn_into::<Array>().map(|items| items.iter().filter_map(|item| item.as_string()).collect()).unwrap_or_default()
}

fn text(path: &Path) -> JsValue {
    path.to_string_lossy().as_ref().into()
}

fn field(value: &JsValue, key: &str) -> JsValue {
    Reflect::get(value, &key.into()).unwrap_or(JsValue::NULL)
}

pub fn tell(name: &str, args: &[JsValue]) {
    if let Err(error) = call(name, args) {
        log::error!("{name}: {error}");
    }
}

pub fn call(name: &str, args: &[JsValue]) -> std::io::Result<JsValue> {
    let window = web_sys::window().ok_or(std::io::ErrorKind::Unsupported)?;
    let files = field(&field(&window, "editorHost"), "files");
    let function = field(&files, name).dyn_into::<Function>().map_err(|_| std::io::ErrorKind::Unsupported)?;
    checked(function.apply(&files, &args.iter().collect::<Array>()))
}

pub async fn ask(name: &str, args: &[JsValue]) -> std::io::Result<JsValue> {
    checked(JsFuture::from(Promise::resolve(&call(name, args)?)).await)
}

fn checked(reply: Result<JsValue, JsValue>) -> std::io::Result<JsValue> {
    let reply = reply.map_err(|error| std::io::Error::other(message(&error)))?;
    match field(&reply, "error").as_string() {
        Some(_) if field(&reply, "missing").is_truthy() => Err(std::io::ErrorKind::NotFound.into()),
        Some(error) => Err(std::io::Error::other(error)),
        None => Ok(reply),
    }
}

async fn settled(name: &str, args: &[JsValue]) -> Option<JsValue> {
    ask(name, args).await.map_err(|error| log::error!("{name}: {error}")).ok()
}

fn message(error: &JsValue) -> String {
    field(error, "message").as_string().unwrap_or_else(|| "the file could not be reached".to_owned())
}
