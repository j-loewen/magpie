//! Magpie for Windows. Shows the web app of the user's Magpie server in a window of its own.
//!
//! Two windows, one at a time: "connect" (the local page in clients/connect) and "server" (the web
//! app); files opened from a note get extra windows. What differs from a browser: plain HTTP counts
//! as secure for the chosen server, so there is no "Not secure" bar and copying works.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod scheme;
mod server;

use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse},
    AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder, Wry,
};
use tauri_plugin_opener::OpenerExt;

const CONNECT: &str = "connect";
const SERVER: &str = "server";
/// Addresses the page or the system browser opens to talk to the app: packages/shared/src/shell.ts.
const APP_SCHEME: &str = "magpie";
/// SSO_FINISH_PATH in shell.ts.
const SSO_FINISH_PATH: &str = "/sso-finish";
/// How long a sign-in in the system browser may take.
const SIGN_IN_TIME: Duration = Duration::from_secs(10 * 60);

#[derive(Default)]
struct AppState {
    /// For the connect page: the saved server didn't answer.
    failed: bool,
    /// Where the web app is now, e.g. after a redirect to HTTPS.
    origin: Option<url::Origin>,
    /// When the page sent the user to the system browser to sign in.
    sign_in_started: Option<Instant>,
}

type SharedState = Mutex<AppState>;

#[derive(Serialize)]
struct PageState {
    platform: &'static str,
    server: Option<String>,
    failed: bool,
}

#[derive(Serialize)]
struct ConnectResult {
    ok: bool,
    error: Option<&'static str>,
}

#[tauri::command]
fn state(app: AppHandle, state: State<'_, SharedState>) -> PageState {
    PageState { platform: std::env::consts::OS, server: saved_server(&app), failed: state.lock().unwrap().failed }
}

#[tauri::command]
async fn connect(app: AppHandle, address: String) -> ConnectResult {
    let failed = |error| ConnectResult { ok: false, error: Some(error) };
    let server = match server::find(&address, Duration::from_secs(8)).await {
        Ok(server) => server,
        Err(e) => return failed(e.code()),
    };
    if let Err(e) = save_server(&app, &server) {
        eprintln!("Can't save the server address: {e}");
    }
    match open_server(&app, &server) {
        Ok(()) => ConnectResult { ok: true, error: None },
        Err(e) => {
            eprintln!("Can't open {server}: {e}");
            failed("unreachable")
        }
    }
}

fn server_file(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join("server.txt"))
}

fn saved_server(app: &AppHandle) -> Option<String> {
    let text = fs::read_to_string(server_file(app).ok()?).ok()?;
    server::candidates(&text)?.into_iter().next()
}

fn save_server(app: &AppHandle, server: &str) -> tauri::Result<()> {
    let file = server_file(app)?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(file, server)?;
    Ok(())
}

fn open_connect(app: &AppHandle, failed: bool) -> tauri::Result<()> {
    app.state::<SharedState>().lock().unwrap().failed = failed;
    if app.get_webview_window(CONNECT).is_none() {
        WebviewWindowBuilder::new(app, CONNECT, WebviewUrl::default())
            .title("Magpie")
            .inner_size(560.0, 640.0)
            .min_inner_size(360.0, 480.0)
            .center()
            .build()?;
    }
    // The web app and the files opened from it.
    for (label, window) in app.webview_windows() {
        if label != CONNECT {
            let _ = window.destroy();
        }
    }
    Ok(())
}

/// Browser flags for the server's windows. They replace the ones wry sets, so those are repeated.
fn browser_args(server: &str) -> String {
    let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection");
    if server.starts_with("http://") {
        // Browsers offer some things (e.g. the clipboard) only to "secure" pages. The user chose
        // this server, usually one at home without HTTPS.
        args.push_str(" --unsafely-treat-insecure-origin-as-secure=");
        args.push_str(server);
    }
    args
}

/// Every server has its own browser data: WebView2 needs that for windows with different flags,
/// and it keeps the sign-ins apart.
fn data_directory(app: &AppHandle, server: &str) -> tauri::Result<PathBuf> {
    let name: String = server.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-') { c } else { '_' }).collect();
    Ok(app.path().app_local_data_dir()?.join("servers").join(name))
}

fn init_script(app: &AppHandle) -> String {
    let info = serde_json::json!({ "platform": std::env::consts::OS, "version": app.package_info().version.to_string() });
    // The shortcut helps when the page has no "Change server" in reach.
    format!(
        "window.magpieApp = {info};
        window.addEventListener('keydown', (e) => {{
          if (e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyS') {{ e.preventDefault(); location.href = '{APP_SCHEME}://change-server'; }}
        }}, true);"
    )
}

/// Opens links to other sites in the user's browser.
fn open_external(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// The page opened a magpie:// address.
fn app_address(app: &AppHandle, url: &Url) {
    match url.host_str() {
        Some("change-server") => {
            // Not from inside the navigation handler: it belongs to the window that is about to close.
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = open_connect(&app, false) {
                    eprintln!("Can't open the connect page: {e}");
                }
            });
        }
        Some("open") => {
            let target = url.query_pairs().find(|(key, _)| key == "url").and_then(|(_, value)| Url::parse(&value).ok());
            if let Some(target) = target.filter(|t| matches!(t.scheme(), "http" | "https")) {
                app.state::<SharedState>().lock().unwrap().sign_in_started = Some(Instant::now());
                if let Err(e) = scheme::ensure_registered(APP_SCHEME) {
                    eprintln!("Can't register {APP_SCHEME}:// addresses: {e}");
                }
                open_external(app, &target);
            }
        }
        _ => {}
    }
}

/// The code in magpie://signed-in?code=…, which the system browser opens after signing in.
fn sign_in_code(address: &str) -> Option<String> {
    let url = Url::parse(address).ok()?;
    if url.scheme() != APP_SCHEME || url.host_str() != Some("signed-in") {
        return None;
    }
    let (_, code) = url.query_pairs().find(|(key, _)| key == "code")?;
    let valid = (1..=100).contains(&code.len()) && code.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
    valid.then(|| code.into_owned())
}

/// Lets the page finish a sign-in. Only right after the page started one, so that other websites
/// can't navigate the app. Whether the code is good is for the server to decide.
fn finish_sign_in(app: &AppHandle, code: &str) {
    let origin = {
        let state = app.state::<SharedState>();
        let mut state = state.lock().unwrap();
        if state.sign_in_started.take().is_none_or(|start| start.elapsed() > SIGN_IN_TIME) {
            return;
        }
        state.origin.clone()
    };
    let Some(mut url) = origin.and_then(|origin| Url::parse(&origin.ascii_serialization()).ok()) else { return };
    url.set_path(SSO_FINISH_PATH);
    url.query_pairs_mut().append_pair("code", code);
    if let Some(window) = app.get_webview_window(SERVER) {
        if let Err(e) = window.navigate(url) {
            eprintln!("Can't finish the sign-in: {e}");
        }
    }
}

/// A window for pages of the server: the web app itself, or a file opened from it.
fn server_window<'a>(app: &'a AppHandle, label: &str, url: Url, server: &str) -> tauri::Result<WebviewWindowBuilder<'a, Wry, AppHandle>> {
    let host = url.host_str().map(str::to_owned);
    let main = label == SERVER;
    let (nav_app, new_window_app) = (app.clone(), app.clone());
    let server_address = server.to_owned();

    Ok(WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .title("Magpie")
        .min_inner_size(360.0, 480.0)
        .data_directory(data_directory(app, server)?)
        .additional_browser_args(&browser_args(server))
        .initialization_script(init_script(app))
        // Or Tauri takes dropped files, and dragging doesn't work in the page at all.
        .disable_drag_drop_handler()
        .on_navigation(move |url| {
            if url.scheme() == APP_SCHEME {
                app_address(&nav_app, url);
                return false;
            }
            if matches!(url.scheme(), "blob" | "about") {
                return true;
            }
            // Any scheme and port of the same host, so a redirect to HTTPS stays in the window.
            if matches!(url.scheme(), "http" | "https") && url.host_str() == host.as_deref() {
                if main {
                    nav_app.state::<SharedState>().lock().unwrap().origin = Some(url.origin());
                }
                return true;
            }
            open_external(&nav_app, url);
            false
        })
        .on_new_window(move |url, features| {
            // Only the exact address: other ports of the host are other apps.
            let ours = new_window_app.state::<SharedState>().lock().unwrap().origin.as_ref() == Some(&url.origin());
            if ours {
                // Files need the sign-in, which the user's browser doesn't have.
                match open_file_window(&new_window_app, url, &server_address, features) {
                    Ok(window) => return NewWindowResponse::Create { window },
                    Err(e) => eprintln!("Can't open a window: {e}"),
                }
            } else {
                open_external(&new_window_app, &url);
            }
            NewWindowResponse::Deny
        }))
}

fn open_file_window(app: &AppHandle, url: Url, server: &str, features: NewWindowFeatures) -> tauri::Result<tauri::WebviewWindow> {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    let label = format!("file-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    server_window(app, &label, url, server)?
        .inner_size(1000.0, 800.0)
        .window_features(features)
        .build()
}

fn open_server(app: &AppHandle, server: &str) -> tauri::Result<()> {
    let url: Url = server.parse().map_err(|_| tauri::Error::InvalidWebviewUrl("not an address"))?;
    app.state::<SharedState>().lock().unwrap().origin = Some(url.origin());
    server_window(app, SERVER, url, server)?.inner_size(1280.0, 860.0).build()?;
    if let Some(window) = app.get_webview_window(CONNECT) {
        let _ = window.destroy();
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        // First, so that a second start only brings the open window to the front. Windows also
        // starts the app a second time for a magpie:// address.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if let Some(code) = args.iter().find_map(|arg| sign_in_code(arg)) {
                finish_sign_in(app, &code);
            }
            for label in [SERVER, CONNECT] {
                if let Some(window) = app.get_webview_window(label) {
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().with_filter(|label| label == SERVER).build())
        // Its script for links would call a command that the server's pages may not use.
        // They go through on_navigation and on_new_window instead.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .manage(SharedState::default())
        .invoke_handler(tauri::generate_handler![state, connect])
        .setup(|app| {
            let app = app.handle().clone();
            let Some(server) = saved_server(&app) else {
                open_connect(&app, false)?;
                return Ok(());
            };
            tauri::async_runtime::spawn(async move {
                // Short: nothing is on screen yet. "Try again" waits longer.
                let opened = match server::find(&server, Duration::from_secs(3)).await {
                    Ok(server) => open_server(&app, &server),
                    Err(_) => open_connect(&app, true),
                };
                if let Err(e) = opened {
                    eprintln!("Can't open a window: {e}");
                    app.exit(1);
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Magpie");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_way_back_from_the_browser() {
        assert_eq!(sign_in_code("magpie://signed-in?code=aB3-_x"), Some("aB3-_x".into()));
        // Browsers may add a slash.
        assert_eq!(sign_in_code("magpie://signed-in/?code=abc"), Some("abc".into()));
        for other in ["magpie://signed-in", "magpie://signed-in?code=", "magpie://signed-in?code=a%2Fb", "magpie://open?url=https://x.org", "https://signed-in?code=abc", "--flag"] {
            assert_eq!(sign_in_code(other), None, "{other}");
        }
    }
}
