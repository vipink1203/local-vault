#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod browser;
mod fill;
mod mac;

use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, RunEvent, State, WebviewWindow, WindowEvent};
use vault_core::{crypto::Cost, session::{free_soon, online_check, Request, Session}, Error};

#[derive(Clone)]
struct Vault(Arc<Mutex<Session>>);
#[derive(Default)]
struct Dropped(Mutex<Option<PathBuf>>);

#[derive(Serialize)]
struct Problem { code: &'static str, message: String }
impl From<Error> for Problem { fn from(e: Error) -> Self { Problem { code: e.code(), message: e.to_string() } } }

/// Runs off the main thread, because unlocking is slow on purpose and prompts wait for the person.
async fn work(v: Vault, f: impl FnOnce(&mut Session) -> vault_core::Result<Value> + Send + 'static) -> Result<Value, Problem> {
    let r = tauri::async_runtime::spawn_blocking(move || f(&mut v.0.lock().unwrap_or_else(|p| p.into_inner()))).await;
    r.map_err(|_| Problem { code: "storage", message: "Something went wrong. Lock the vault and try again.".into() })?.map_err(Into::into)
}
#[tauri::command]
async fn call(w: WebviewWindow, v: State<'_, Vault>, request: Request) -> Result<Value, Problem> {
    // The panel over other apps has its own short list of commands.
    if w.label() != "main" { return Err(Error::Cancelled.into()); }
    work(v.inner().clone(), move |s| s.call(request)).await
}
/// The only thing in this app that goes online, and only from the Check button.
#[tauri::command]
async fn check_online(w: WebviewWindow, v: State<'_, Vault>) -> Result<Value, Problem> {
    if w.label() != "main" { return Err(Error::Cancelled.into()); }
    let v = v.inner().clone();
    tauri::async_runtime::spawn_blocking(move || online_check(&v.0, &mac::range)).await.map_err(|_| Problem { code: "storage", message: "The check stopped. Try again.".into() })?.map_err(Into::into)
}
/// Imports the file that was last dropped on the window.
#[tauri::command]
async fn import_drop(w: WebviewWindow, v: State<'_, Vault>, d: State<'_, Dropped>) -> Result<Value, Problem> {
    if w.label() != "main" { return Err(Error::Cancelled.into()); }
    let p = d.0.lock().unwrap().take().ok_or(Error::Cancelled)?;
    work(v.inner().clone(), move |s| s.import_file(p)).await
}

/// Lets the test script in tests/app print what it found.
#[cfg(debug_assertions)]
#[tauri::command]
fn report(text: String) { println!("{text}") }
#[cfg(debug_assertions)]
#[tauri::command]
fn in_panel(app: AppHandle, js: String) { if let Some(w) = app.get_webview_window("fill") { let _ = w.eval(js); } }

static APP: OnceLock<AppHandle> = OnceLock::new();
/// Filling is on, so closing the window keeps the app running.
static STAY: AtomicBool = AtomicBool::new(false);

fn show(app: &AppHandle) { if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); } }
/// Answers the browser extension, then lets an open window catch up. Unlocking Vault is the only yes it needs:
/// the core still checks the address, and a locked vault gives nothing.
fn from_browser(app: &AppHandle, m: Value) -> Value {
    let Some(v) = app.try_state::<Vault>() else { return Value::Null };
    let changes = matches!(m["cmd"].as_str(), Some("save" | "make"));
    let Some(mut s) = free_soon(&v.0, Duration::from_secs(2)) else { return json!({ "err": { "code": "busy", "message": "Vault is waiting for you in its own window. Finish there, then try again." } }) };
    let item = if m["cmd"] == "show" { m["id"].as_str().map(str::to_string) } else { None };
    let locks = m["cmd"] == "lock";
    let r = s.browser(m);
    drop(s);
    if r.get("ok").is_some() {
        if let Some(id) = item { show(app); let _ = app.emit("show", id); }
        if locks { let _ = app.emit("locked", ()); }
    }
    if changes && r.get("ok").is_some() { let _ = app.emit("changed", ()); }
    r
}
/// Called by macOS on the main thread, so the work moves elsewhere at once.
extern "C" fn going_to_sleep() {
    std::thread::spawn(|| if let Some(a) = APP.get() {
        if a.state::<Vault>().0.lock().unwrap_or_else(|p| p.into_inner()).asleep() { let _ = a.emit("locked", ()); }
    });
}

fn main() {
    // A crash must not write the app's memory, and any open password with it, to disk.
    // SAFETY: plain value passed by reference for the length of the call.
    unsafe { libc::setrlimit(libc::RLIMIT_CORE, &libc::rlimit { rlim_cur: 0, rlim_max: 0 }) };

    if browser::started_by_browser() { return browser::relay(); }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Dropped::default())
        .setup(|app| {
            let h = app.handle().clone();
            let dir = browser::data_dir();
            let v = Vault(Arc::new(Mutex::new(Session::new(&dir, Box::new(mac::Mac(h.clone())), Cost::STRONG)?)));
            app.manage(v.clone());
            let _ = APP.set(h.clone());
            mac::watch_sleep(going_to_sleep);
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(1));
                // Busy means someone is using it, so skipping this second is fine. A past panic can
                // poison the lock; recover from it rather than letting idle auto-lock stop for good.
                let locked = match v.0.try_lock() {
                    Ok(mut s) => s.tick(),
                    Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner().tick(),
                    Err(std::sync::TryLockError::WouldBlock) => false,
                };
                if locked { let _ = h.emit("locked", ()); }
            });
            #[cfg(debug_assertions)]
            if let Ok(f) = std::env::var("VAULT_SCRIPT") {
                let (w, js) = (app.get_webview_window("main").unwrap(), std::fs::read_to_string(f)?);
                std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(2)); let _ = w.eval(js); });
            }
            Ok(())
        })
        .on_window_event(|w, e| if let (WindowEvent::CloseRequested { api, .. }, "main") = (e, w.label()) {
            if STAY.load(Ordering::SeqCst) { api.prevent_close(); let _ = w.hide(); } else { w.app_handle().exit(0) }
        } else if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = e {
            if let [one] = &paths[..] { *w.state::<Dropped>().0.lock().unwrap() = Some(one.clone()); let _ = w.emit("dropped", ()); }
        })
        .invoke_handler(tauri::generate_handler![call, check_online, import_drop, fill::panel, #[cfg(debug_assertions)] report, #[cfg(debug_assertions)] in_panel])
        .build(tauri::generate_context!())
        .expect("the app could not start");
    // A test run never takes the keyboard from the person at this Mac. Set before the start, because the window comes
    // to the front while the app starts.
    #[cfg(debug_assertions)]
    let app = { let mut a = app; if std::env::var_os("VAULT_DIR").is_some() { a.set_activation_policy(tauri::ActivationPolicy::Prohibited); } a };
    app.run(|a, e| match e {
        RunEvent::Exit => { mac::clear_copied(); let _ = browser::listen(false, |_| Value::Null); }
        RunEvent::Reopen { .. } => show(a),
        _ => {}
    });
}
