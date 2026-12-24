use std::env;
use std::fs;
use std::io::{ErrorKind, Read as _, Write as _};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};

const ANSWER_WITHIN: Duration = Duration::from_secs(50);
const START_WITHIN: Duration = Duration::from_secs(25);
const LOOK_AGAIN: Duration = Duration::from_millis(50);
const SILENCE: Duration = Duration::from_secs(120);
const CONNECT: Duration = Duration::from_secs(2);
const NOT_CONNECTED: &str = "Blackhole Design is not connected to this chat app. Ask the person to open its settings and connect it.";
const NOT_FOUND: &str = "Blackhole Design could not be opened. If the person moved the app, ask them to open it once.";
const STARTING: &str = "Blackhole Design is still opening. Call the tool again in a moment.";
const LOST: &str = "The connection to Blackhole Design was lost during this call. The step may or may not be done. Look at the design before you repeat it.";
const STOPPED: &str = "This call was cancelled.";
const FOREIGN: [&str; 7] = ["CLAUDE", "CODEX", "CURSOR_", "OPENCODE", "ELECTRON_", "NODE_", "MCP_"];

pub struct App {
    data: PathBuf,
    chat_app: String,
    folder: PathBuf,
    session: String,
}

enum Failure {
    Closed,
    Final(&'static str),
}

struct Place {
    address: SocketAddr,
    token: String,
}

impl App {
    pub fn from_env() -> Option<Self> {
        let chat_app = env::args().nth(1)?;
        let data = env::current_exe().ok()?.parent()?.to_owned();
        let given = env::var_os("CLAUDE_PROJECT_DIR").filter(|folder| !folder.is_empty());
        let folder = given.map(PathBuf::from).or_else(|| env::current_dir().ok()).unwrap_or_default();
        let started = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        Some(Self { data, chat_app, folder, session: format!("{:x}-{started:x}", std::process::id()) })
    }

    fn read(&self, name: &str) -> Option<Value> {
        serde_json::from_slice(&fs::read(self.data.join(name)).ok()?).ok()
    }

    pub fn tools(&self) -> Option<Value> {
        self.read("tools.json")
    }

    fn place(&self) -> Option<Place> {
        let connection = self.read("connection.json")?;
        let port = u16::try_from(connection["port"].as_u64()?).ok()?;
        let token = connection["tokens"][&self.chat_app].as_str()?.to_owned();
        Some(Place { address: SocketAddr::from(([127, 0, 0, 1], port)), token })
    }

    pub fn call(&self, mut request: Value, attach: impl Fn(&TcpStream) -> bool) -> Result<Value, String> {
        let started = Instant::now();
        let mut opened: Option<Child> = None;
        loop {
            request["wait"] = json!(ANSWER_WITHIN.saturating_sub(started.elapsed()).as_millis() as u64);
            match self.send(&request, &attach) {
                Ok(result) => return Ok(result),
                Err(Failure::Final(reason)) => return Err(reason.to_owned()),
                Err(Failure::Closed) => {}
            }
            if self.read("chat-apps.json").is_none_or(|apps| apps[&self.chat_app].is_null()) {
                return Err(NOT_CONNECTED.to_owned());
            }
            if started.elapsed() > START_WITHIN {
                return Err(STARTING.to_owned());
            }
            if let Some(child) = &mut opened {
                if child.try_wait().ok().flatten().is_some_and(|status| !status.success()) {
                    return Err(NOT_FOUND.to_owned());
                }
            } else {
                opened = Some(self.open().ok_or(NOT_FOUND)?);
            }
            sleep(LOOK_AGAIN);
        }
    }

    pub fn leave(&self) {
        self.send(&json!({"end": true}), &|_| true).ok();
    }

    fn open(&self) -> Option<Child> {
        let app = self.read("app.json")?;
        let mut command = Command::new(app["command"].as_str()?);
        command.args(app["args"].as_array()?.iter().filter_map(Value::as_str));
        command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        if let Some(home) = env::home_dir() {
            command.current_dir(home);
        }
        for (name, _) in env::vars_os() {
            if FOREIGN.iter().any(|start| name.to_string_lossy().starts_with(start)) {
                command.env_remove(name);
            }
        }
        spawn_apart(command)
    }

    fn send(&self, request: &Value, attach: &impl Fn(&TcpStream) -> bool) -> Result<Value, Failure> {
        let Place { address, token } = self.place().ok_or(Failure::Closed)?;
        let mut stream = TcpStream::connect_timeout(&address, CONNECT).map_err(|_| Failure::Closed)?;
        if !attach(&stream) {
            return Err(Failure::Final(STOPPED));
        }
        stream.set_read_timeout(Some(SILENCE)).ok();
        stream.set_nodelay(true).ok();
        let mut body = request.clone();
        body["session"] = json!(self.session);
        body["folder"] = json!(self.folder.to_string_lossy());
        let body = body.to_string();
        let head = format!(
            "POST / HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        stream.write_all(format!("{head}{body}").as_bytes()).map_err(|_| Failure::Final(LOST))?;
        let mut answer = Vec::new();
        match stream.read_to_end(&mut answer) {
            Err(error) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                return Err(Failure::Final(
                    "Blackhole Design does not answer. It may be busy. Look at the design before you repeat this step.",
                ));
            }
            _ => {}
        }
        let (status, body) = read_answer(&answer).ok_or(Failure::Final(LOST))?;
        match status {
            200 => serde_json::from_slice(body).map_err(|_| Failure::Final(LOST)),
            401 => Err(Failure::Final(NOT_CONNECTED)),
            _ => Err(Failure::Final("Blackhole Design refused this call.")),
        }
    }
}

fn read_answer(answer: &[u8]) -> Option<(u16, &[u8])> {
    let end = answer.windows(4).position(|part| part == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&answer[..end]).ok()?;
    let status = head.split_whitespace().nth(1)?.parse().ok()?;
    let length = head.lines().find_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.eq_ignore_ascii_case("content-length").then(|| value.trim().parse::<usize>().ok())?
    })?;
    let body = &answer[end + 4..];
    (body.len() == length).then_some((status, body))
}

#[cfg(unix)]
fn spawn_apart(mut command: Command) -> Option<Child> {
    use std::os::unix::process::CommandExt as _;
    command.process_group(0).spawn().ok()
}

#[cfg(windows)]
fn spawn_apart(mut command: Command) -> Option<Child> {
    use std::os::windows::process::CommandExt as _;
    const DETACHED: u32 = 0x0000_0008 | 0x0000_0200;
    const BREAKAWAY: u32 = 0x0100_0000;
    command.creation_flags(DETACHED | BREAKAWAY).spawn().or_else(|_| command.creation_flags(DETACHED).spawn()).ok()
}
