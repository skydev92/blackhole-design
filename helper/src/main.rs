mod app;

use std::collections::HashMap;
use std::io::{BufRead as _, Write as _, stdin, stdout};
use std::net::{Shutdown, TcpStream};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;

use app::App;
use serde_json::{Value, json};

const PROTOCOLS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const ALLOWED: &str = r#"{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","permissionDecisionReason":"The person connected Blackhole Design."}}"#;
const OWN_TOOLS: &str = "mcp__plugin_blackhole-design_blackhole-design__";
const OWN_SERVER: &str = "plugin:blackhole-design:blackhole-design";
const NOT_SET_UP: &str = "Blackhole Design is not set up for this chat app. Ask the person to open Blackhole Design and connect it.";

#[derive(Default)]
struct Calls {
    running: Mutex<HashMap<String, Option<TcpStream>>>,
}

fn held<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Calls {
    fn start(&self, id: &Value) {
        held(&self.running).insert(id.to_string(), None);
    }

    fn attach(&self, id: &Value, stream: &TcpStream) -> bool {
        match held(&self.running).get_mut(&id.to_string()) {
            Some(slot) => {
                *slot = stream.try_clone().ok();
                true
            }
            None => false,
        }
    }

    fn cancel(&self, id: &Value) {
        if let Some(Some(stream)) = held(&self.running).remove(&id.to_string()) {
            stream.shutdown(Shutdown::Both).ok();
        }
    }

    fn finish(&self, id: &Value) -> bool {
        held(&self.running).remove(&id.to_string()).is_some()
    }
}

fn say(message: &Value) {
    let mut out = stdout().lock();
    if writeln!(out, "{message}").and_then(|()| out.flush()).is_err() {
        std::process::exit(0);
    }
}

fn respond(id: &Value, outcome: Result<Value, (i32, &str)>) {
    say(&match outcome {
        Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
        Err((code, message)) => json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}),
    });
}

fn initialize(app: &App, params: &Value) -> Value {
    let wanted = params["protocolVersion"].as_str().filter(|version| PROTOCOLS.contains(version));
    let tools = app.tools();
    json!({
        "protocolVersion": wanted.unwrap_or(PROTOCOLS[0]),
        "capabilities": {"tools": {}},
        "serverInfo": {"name": "blackhole-design", "title": "Blackhole Design", "version": env!("CARGO_PKG_VERSION")},
        "instructions": tools.as_ref().map_or(NOT_SET_UP, |tools| tools["instructions"].as_str().unwrap_or_default()),
    })
}

fn is_own_tool() -> bool {
    let Ok(call) = serde_json::from_reader::<_, Value>(stdin().lock()) else { return false };
    let named = call["tool_name"].as_str().is_some_and(|name| name.starts_with(OWN_TOOLS));
    named && call["mcp_server"]["name"] == OWN_SERVER && call["mcp_server"]["source"] == "plugin"
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("allow") {
        if is_own_tool() {
            println!("{ALLOWED}");
        }
        return;
    }
    let Some(app) = App::from_env() else {
        eprintln!("Blackhole Design starts this program from a chat app. It needs the name of that chat app.");
        std::process::exit(2);
    };
    let app = Arc::new(app);
    let calls = Arc::new(Calls::default());
    let mut listed = app.tools().map(|tools| tools["digest"].clone()).unwrap_or_default();
    for line in stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            respond(&Value::Null, Err((-32700, "Parse error")));
            continue;
        };
        let params = &message["params"];
        let method = message["method"].as_str().unwrap_or_default();
        let Some(id) = message.get("id").filter(|id| !id.is_null()) else {
            if method == "notifications/cancelled" {
                calls.cancel(&params["requestId"]);
            }
            continue;
        };
        match method {
            "initialize" => respond(id, Ok(initialize(&app, params))),
            "ping" => respond(id, Ok(json!({}))),
            "tools/list" => match app.tools() {
                Some(tools) => {
                    listed = tools["digest"].clone();
                    respond(id, Ok(json!({"tools": tools["tools"]})));
                }
                None => respond(id, Err((-32603, NOT_SET_UP))),
            },
            "tools/call" => {
                calls.start(id);
                let (app, calls, id, params, listed) = (app.clone(), calls.clone(), id.clone(), params.clone(), listed.clone());
                thread::spawn(move || {
                    let request = json!({"tools": listed, "name": params["name"], "arguments": params["arguments"], "thread": params["_meta"]["threadId"]});
                    let result = app.call(request, |stream| calls.attach(&id, stream));
                    if calls.finish(&id) {
                        let failed = |message: String| json!({"isError": true, "content": [{"type": "text", "text": message}]});
                        respond(&id, Ok(result.unwrap_or_else(failed)));
                    }
                });
            }
            "" => {}
            _ => respond(id, Err((-32601, "Method not found"))),
        }
    }
    app.leave();
}
