//! cargo run -p vault-harness -- <port> <empty folder> <ui folder>
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tiny_http::{Header, Method, Response, Server};
use std::sync::Mutex;
use vault_core::{crypto::Cost, session::{online_check, Session}, Result};
use vault_harness::Fake;

fn answer(r: Result<Value>) -> Value { match r { Ok(v) => json!({ "ok": v }), Err(e) => json!({ "err": { "code": e.code(), "message": e.to_string() } }) } }

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (dir, ui) = (PathBuf::from(&a[2]), PathBuf::from(&a[3]));
    let mac = Fake::new(dir.join("Vault Backups"));
    // The page uses the real clock for words like "today", so start from the same time.
    mac.0.lock().unwrap().now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    let start = || Mutex::new(Session::new(&dir.join("data"), Box::new(mac.clone()), Cost::TEST).unwrap());
    let mut s = Some(start());
    let server = Server::http(format!("127.0.0.1:{}", a[1])).unwrap();
    println!("ready");
    for mut r in server.incoming_requests() {
        let mut body = String::new();
        let _ = r.as_reader().read_to_string(&mut body);
        let v: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
        let url = r.url().split('?').next().unwrap().to_string();
        let out = match (r.method(), &*url) {
            (Method::Post, "/call") => match serde_json::from_value(v) {
                Ok(q) => answer(s.as_mut().unwrap().get_mut().unwrap().call(q)),
                Err(e) => json!({ "err": { "code": "request", "message": e.to_string() } }),
            },
            (Method::Post, "/tick") => json!(s.as_mut().is_some_and(|s| s.get_mut().unwrap().tick())),
            (Method::Post, "/asleep") => json!(s.as_mut().unwrap().get_mut().unwrap().asleep()),
            (Method::Post, "/check") => answer(online_check(s.as_ref().unwrap(), &|p| mac.range(p))),
            (Method::Post, "/browser") => s.as_mut().unwrap().get_mut().unwrap().browser(v),
            // The panel's requests, as app/src/fill.rs answers them, with typing into the app left out.
            (Method::Post, "/panel") => {
                let (s, t) = (s.as_mut().unwrap().get_mut().unwrap(), mac.0.lock().unwrap().target.clone());
                match v["cmd"].as_str().unwrap() {
                    "state" => json!({ "ok": s.panel(&t) }),
                    "fill" => answer(s.fill(v["id"].as_str().unwrap(), &t, v["near"] == true).map(|_| Value::Null)),
                    _ => json!({ "ok": null }),
                }
            }
            (Method::Post, "/quit") => { drop(s.take()); s = Some(start()); json!(null) }
            (Method::Post, "/quit-only") => { drop(s.take()); json!(null) }
            (Method::Post, "/start") => { s = Some(start()); json!(null) }
            (Method::Post, "/mac") => {
                let mut m = mac.0.lock().unwrap();
                if let Some(n) = v["forward"].as_i64() { m.now += n * 1000 }
                if let Some(x) = v["boot"].as_str() { m.boot = x.into() }
                if let Some(x) = v["touch"].as_bool() { m.touch = x }
                if let Some(x) = v["finger"].as_str() { m.finger = x.into() }
                if let Some(x) = v["pick"].as_str() { m.pick = Some(x.into()) }
                if let Some(x) = v["may_fill"].as_bool() { m.may_fill = x }
                if let Some(x) = v["offline"].as_bool() { m.offline = x }
                if let Some(x) = v["leaked"].as_array() { m.leaked = x.iter().filter_map(|x| x.as_str()).map(String::from).collect() }
                if !v["target"].is_null() { m.target = serde_json::from_value(v["target"].clone()).unwrap() }
                json!({ "helpers": m.helpers, "asked_fill": m.asked_fill, "shown": m.shown, "asked": m.asked, "clip": m.clip, "clear_after": m.clear_after, "opened": m.opened, "printed": m.printed, "now": m.now })
            }
            (Method::Get, p) => {
                let name = if p == "/" { "index.html" } else { &p[1..] };
                // The app's own bridge talks to Tauri; the browser gets the one for this server.
                let file = if name == "bridge.js" { Path::new(env!("CARGO_MANIFEST_DIR")).join("bridge.js") } else { ui.join(name) };
                let kind = match name.rsplit('.').next() { Some("html") => "text/html; charset=utf-8", Some("css") => "text/css", Some("jpg") => "image/jpeg", _ => "text/javascript" };
                let _ = match std::fs::read(file) { Ok(b) if !name.contains("..") => r.respond(Response::from_data(b).with_header(Header::from_bytes("Content-Type", kind).unwrap())), _ => r.respond(Response::empty(404)) };
                continue;
            }
            _ => json!(null),
        };
        let _ = r.respond(Response::from_string(out.to_string()));
    }
}
