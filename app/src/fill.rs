//! The shortcut and the small panel over other apps.
use crate::{mac, Problem, Vault};
use serde::Deserialize;
use serde_json::Value;
use std::sync::{atomic::{AtomicBool, Ordering}, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use vault_core::{session::{Request, Target}, Error, Result};

static MADE: AtomicBool = AtomicBool::new(false);
static TARGET: Mutex<Option<Target>> = Mutex::new(None);

/// Turns the shortcut on or off. The panel is made the first time it is needed.
pub fn set(app: &AppHandle, on: bool) {
    mac::shortcut(on, pressed);
    if !on || MADE.swap(true, Ordering::SeqCst) { return; }
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        // This window stays hidden. Its page moves into a real macOS panel.
        let w = WebviewWindowBuilder::new(&a, "fill", WebviewUrl::App("fill.html".into())).title("Vault autofill").visible(false).focused(false).skip_taskbar(true)
            // macOS slows hidden pages down, and this one must answer at once.
            .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled).inner_size(350.0, 200.0).build();
        match w { Ok(w) => { let _ = w.with_webview(|v| mac::panel_make(v.inner())); } Err(_) => MADE.store(false, Ordering::SeqCst) }
    });
}
/// Called by macOS on the main thread, so the work moves elsewhere at once.
extern "C" fn pressed() {
    std::thread::spawn(|| if let (Some(a), Some(t)) = (crate::APP.get(), mac::target()) {
        *TARGET.lock().unwrap() = Some(t);
        let _ = a.emit_to("fill", "panel", ());
    });
}

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum Ask { State, Size { height: f64 }, Close, Open, Allow, Real { site: String }, Fill { id: String, #[serde(default)] code: bool, #[serde(default)] near: bool } }

/// Everything the panel can ask for. It is told names, never passwords.
#[tauri::command]
pub async fn panel(w: WebviewWindow, v: State<'_, Vault>, request: Ask) -> std::result::Result<Value, Problem> {
    if w.label() != "fill" { return Err(Error::Cancelled.into()); }
    let app = w.app_handle().clone();
    crate::work(v.inner().clone(), move |s| {
        let t = TARGET.lock().unwrap().clone().unwrap_or_default();
        match request {
            Ask::State => return Ok(s.panel(&t)),
            Ask::Size { height } => mac::panel_show(height),
            Ask::Close => mac::panel_hide(),
            Ask::Open => { mac::panel_hide(); crate::show(&app); }
            Ask::Allow => { mac::panel_hide(); s.call(Request::AskFill)?; }
            Ask::Real { site } => { mac::panel_hide(); s.call(Request::OpenReal { site })?; }
            Ask::Fill { id, code, near } => {
                let f = s.fill(&id, &t, near)?;
                if code && f.code.is_empty() { return Err(Error::invalid("The one-time code for this login is not valid.")); }
                mac::panel_hide();
                // Gives the other app its keyboard back first.
                std::thread::sleep(Duration::from_millis(120));
                if code { mac::fill("", "", &f.code) } else { mac::fill(&f.user, &f.pw, "") }?;
                let _ = app.emit("changed", ());
            }
        }
        Ok(Value::Null)
    }).await
}
pub fn why(code: i32) -> Result<()> {
    Err(Error::invalid(match code {
        0 => return Ok(()),
        1 => "Another app came to the front. Go back to the login field and try again.",
        2 => "Click the username or password field first, then press the shortcut.",
        3 => "The page changed while filling. Check its address, then try again.",
        _ => "macOS did not allow it. Check Accessibility in System Settings.",
    }))
}
