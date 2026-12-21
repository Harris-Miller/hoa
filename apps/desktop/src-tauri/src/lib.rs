use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::io::{Read, Write};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::Mutex;
use tauri::ipc::Channel;
use tauri::webview::PageLoadEvent;
use tauri::{Manager, State};

/// HOA home directory name under the OS home. Must equal `HOA_HOME_DIRNAME` in `@lib/hoa-home` and the `.hoa` in the
/// `capabilities/*.json` shell scopes (guarded by `tauriShellScope.test.ts`).
const HOA_HOME_DIRNAME: &str = ".hoa";

/// The HOA home: `HOA_HOME` when set (the same override `@lib/hoa-home` and the Hub honour), else `<home>/.hoa`.
fn hoa_home_dir(home: &Path) -> PathBuf {
    match std::env::var_os("HOA_HOME") {
        Some(over) if !over.is_empty() => PathBuf::from(over),
        _ => home.join(HOA_HOME_DIRNAME),
    }
}

#[derive(Serialize)]
struct HostProcessInfo {
    cwd: String,
    env: HashMap<String, String>,
}

/// PIDs spawned from the WebView via `@tauri-apps/plugin-shell`.
/// Cleared and killed on WebView reload / app exit so orphans cannot keep
/// agent-side session locks (e.g. Codex "already has an active writer").
#[derive(Default)]
struct TrackedChildPids(Mutex<HashSet<u32>>);

#[tauri::command]
fn host_process_info() -> Result<HostProcessInfo, String> {
    let cwd = std::env::current_dir()
        .map_err(|error| error.to_string())?
        .to_string_lossy()
        .into_owned();
    let env = std::env::vars().collect();

    Ok(HostProcessInfo { cwd, env })
}

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[tauri::command]
fn track_child_process(pid: u32, state: State<'_, TrackedChildPids>) {
    if let Ok(mut pids) = state.0.lock() {
        pids.insert(pid);
    }
}

#[tauri::command]
fn untrack_child_process(pid: u32, state: State<'_, TrackedChildPids>) {
    if let Ok(mut pids) = state.0.lock() {
        pids.remove(&pid);
    }
}

/// Kill a tracked child and its descendants (adapters spawn `claude`/`codex` beneath node).
/// Only PIDs registered via `track_child_process` are accepted.
#[tauri::command]
fn kill_tracked_process_tree(pid: u32, state: State<'_, TrackedChildPids>) -> Result<(), String> {
    let tracked = state.0.lock().map(|mut pids| pids.remove(&pid)).unwrap_or(false);
    if !tracked {
        return Err(format!("pid {pid} is not a tracked child process"));
    }
    kill_process_tree(pid);
    Ok(())
}


// ---------------------------------------------------------------------------------------------
// Antigravity provider spawn boundary
// ---------------------------------------------------------------------------------------------
// The shell plugin only spawns commands named in static capability scopes, and the active Antigravity
// runtime is selected by `current.json` (no symlink). So the spawn is a constrained command that reads
// that document itself: it never accepts an executable path or arguments from the webview.

#[derive(Deserialize)]
struct RuntimeRef {
    version: String,
}

#[derive(Deserialize)]
struct RuntimeState {
    #[serde(rename = "_tag")]
    tag: String,
}

#[derive(Deserialize)]
struct RuntimeDistribution {
    #[serde(rename = "_tag")]
    tag: String,
    #[serde(default)]
    cmd: String,
    #[serde(default)]
    args: Vec<String>,
}

#[derive(Deserialize)]
struct RuntimeEntry {
    version: String,
    distribution: RuntimeDistribution,
    state: RuntimeState,
}

#[derive(Deserialize)]
struct RuntimeDocument {
    active: Option<RuntimeRef>,
    catalog: Vec<RuntimeEntry>,
}

struct AntigravitySpawn {
    command: PathBuf,
    args: Vec<String>,
}

fn is_safe_segment(segment: &str) -> bool {
    let mut chars = segment.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+'))
}

/// Resolve the active runtime's recorded command + args. Pure, so it is unit-testable.
fn resolve_antigravity_spawn(hoa_home: &Path, document: &str) -> Result<AntigravitySpawn, String> {
    let document: RuntimeDocument = serde_json::from_str(document).map_err(|error| error.to_string())?;
    let active = document.active.ok_or("No Antigravity runtime installed")?;
    let entry = document
        .catalog
        .iter()
        .find(|entry| entry.version == active.version)
        .ok_or("Active Antigravity runtime is not cataloged")?;
    if entry.state.tag != "completed" || entry.distribution.tag != "binary" {
        return Err("Active Antigravity runtime is not a completed binary runtime".into());
    }
    let cmd = entry.distribution.cmd.strip_prefix("./").unwrap_or(&entry.distribution.cmd);
    if !is_safe_segment(&entry.version) || !is_safe_segment(cmd) {
        return Err("Antigravity runtime version or command is unsafe".into());
    }
    let command = hoa_home
        .join("providers")
        .join("antigravity-acp")
        .join("runtime")
        .join(&entry.version)
        .join(cmd);
    Ok(AntigravitySpawn { command, args: entry.distribution.args.clone() })
}

#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
enum ProviderEvent {
    Stdout(Vec<u8>),
    Stderr(Vec<u8>),
    Exit { code: i32 },
}

/// Stdin handles for provider processes spawned through `spawn_antigravity_provider`, keyed by pid.
#[derive(Default)]
struct ProviderStdins(Mutex<HashMap<u32, ChildStdin>>);

fn pump<R: Read + Send + 'static>(mut reader: R, channel: Channel<ProviderEvent>, wrap: fn(Vec<u8>) -> ProviderEvent) {
    std::thread::spawn(move || {
        let mut buffer = [0u8; 8192];
        while let Ok(read) = reader.read(&mut buffer) {
            if read == 0 || channel.send(wrap(buffer[..read].to_vec())).is_err() {
                break;
            }
        }
    });
}

/// Spawn the active Antigravity runtime with piped stdio. `env` is the complete environment (no inheritance).
/// The pid is tracked like shell-plugin children so reload / exit reaps it; kill goes through
/// `kill_tracked_process_tree`.
#[tauri::command]
fn spawn_antigravity_provider(
    app: tauri::AppHandle,
    env: HashMap<String, String>,
    on_event: Channel<ProviderEvent>,
    tracked: State<'_, TrackedChildPids>,
    stdins: State<'_, ProviderStdins>,
) -> Result<u32, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let hoa_home = hoa_home_dir(&home);
    let document = std::fs::read_to_string(hoa_home.join("providers/antigravity-acp/current.json"))
        .map_err(|error| error.to_string())?;
    let spawn = resolve_antigravity_spawn(&hoa_home, &document)?;
    let mut child = Command::new(&spawn.command)
        .args(&spawn.args)
        .env_clear()
        .envs(&env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let pid = child.id();
    if let Some(stdin) = child.stdin.take() {
        if let Ok(mut map) = stdins.0.lock() {
            map.insert(pid, stdin);
        }
    }
    if let Ok(mut pids) = tracked.0.lock() {
        pids.insert(pid);
    }
    if let Some(stdout) = child.stdout.take() {
        pump(stdout, on_event.clone(), ProviderEvent::Stdout);
    }
    if let Some(stderr) = child.stderr.take() {
        pump(stderr, on_event.clone(), ProviderEvent::Stderr);
    }
    let app_handle = app.clone();
    std::thread::spawn(move || {
        let code = child.wait().ok().and_then(|status| status.code()).unwrap_or(1);
        if let Ok(mut pids) = app_handle.state::<TrackedChildPids>().0.lock() {
            pids.remove(&pid);
        }
        if let Ok(mut map) = app_handle.state::<ProviderStdins>().0.lock() {
            map.remove(&pid);
        }
        let _ = on_event.send(ProviderEvent::Exit { code });
    });
    Ok(pid)
}

#[tauri::command]
fn write_provider_stdin(pid: u32, data: Vec<u8>, stdins: State<'_, ProviderStdins>) -> Result<(), String> {
    let mut map = stdins.0.lock().map_err(|error| error.to_string())?;
    let stdin = map.get_mut(&pid).ok_or("unknown provider process")?;
    stdin.write_all(&data).and_then(|_| stdin.flush()).map_err(|error| error.to_string())
}

/// True only for `<hoa home>/providers/<launch-target>/current.json` with no traversal.
fn is_provider_current_json(hoa_home: &Path, path: &Path) -> bool {
    let root = hoa_home.join("providers");
    let Ok(relative) = path.strip_prefix(&root) else {
        return false;
    };
    let parts: Vec<Component> = relative.components().collect();
    if parts.iter().any(|part| !matches!(part, Component::Normal(_))) || parts.len() != 2 {
        return false;
    }
    let id = parts[0].as_os_str().to_string_lossy();
    let valid_id = !id.is_empty()
        && !id.starts_with('-')
        && !id.ends_with('-')
        && !id.contains("--")
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    valid_id && parts[1].as_os_str() == "current.json"
}

/// Atomically replace a provider's `current.json`: temp file beside the target, then rename.
/// Refuses any other path (the shared FileSystem `rename` is unavailable to the webview).
#[tauri::command]
fn atomic_replace_provider_state(
    app: tauri::AppHandle,
    path: String,
    content: String,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let target = PathBuf::from(&path);
    if !is_provider_current_json(&hoa_home_dir(&home), &target) {
        return Err(format!("atomic replace refused for path outside provider state: {path}"));
    }
    let dir = target.parent().ok_or("missing parent directory")?;
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let temp = dir.join(format!("current.json.{}.tmp", std::process::id()));
    let result = std::fs::write(&temp, content).and_then(|_| std::fs::rename(&temp, &target));
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result.map_err(|error| error.to_string())
}

// ---------------------------------------------------------------------------------------------
// Path state
// ---------------------------------------------------------------------------------------------
// `plugin-fs` only answers inside its capability scope (`$HOME`), and refuses elsewhere with an error that looks like any
// other failure. A session's folder (a deleted git worktree) can be anywhere, so this asks the OS. It reveals only whether
// one absolute path is there, never what it holds, and is the only way the webview learns of a path outside that scope.

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum PathState {
    Present,
    /// The OS said the path is not there (`NotFound`, or a parent that is not a directory).
    Absent,
    /// Anything else (permission denied, I/O error, a path the OS rejects): not known to be absent.
    Inaccessible,
}

fn path_state_of(path: &Path) -> PathState {
    if !path.is_absolute() {
        return PathState::Inaccessible;
    }
    match std::fs::metadata(path) {
        Ok(_) => PathState::Present,
        Err(error) if matches!(error.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => {
            PathState::Absent
        }
        Err(_) => PathState::Inaccessible,
    }
}

#[tauri::command]
fn path_state(path: String) -> PathState {
    path_state_of(Path::new(&path))
}

// ---------------------------------------------------------------------------------------------
// Bundled VS Code extension boundary
// ---------------------------------------------------------------------------------------------
// The shell plugin only spawns commands named in static capability scopes, and the VS Code CLI path varies per
// machine. So detect / list / install are constrained commands: the webview supplies no executable path or
// arguments, and install only ever passes the `.vsix` bundled with this app.

const VSCODE_EXTENSION_ID: &str = "harris-miller.hoa-vscode";
const BUNDLED_VSIX_NAME: &str = "hoa-vscode.vsix";

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "_tag")]
enum VscodeDetection {
    /// A working CLI: `code` on PATH, else the CLI inside the VS Code app bundle.
    Cli { path: String },
    /// VS Code is installed but no CLI was found.
    AppOnly,
    NotFound,
}

#[derive(Serialize)]
struct BundledVscodeExtension {
    path: String,
    version: String,
}

/// Per-OS standard locations of the VS Code app directory and of the CLI inside it.
fn vscode_app_locations(local_app_data: Option<&Path>) -> (Vec<PathBuf>, Vec<PathBuf>) {
    if cfg!(target_os = "macos") {
        let app = PathBuf::from("/Applications/Visual Studio Code.app");
        (vec![app.join("Contents/Resources/app/bin/code")], vec![app])
    } else if cfg!(target_os = "windows") {
        let app = local_app_data.map(|dir| dir.join("Programs/Microsoft VS Code"));
        (
            app.iter().map(|app| app.join("bin/code.cmd")).collect(),
            app.into_iter().collect(),
        )
    } else {
        (
            vec![PathBuf::from("/usr/share/code/bin/code"), PathBuf::from("/usr/bin/code")],
            vec![PathBuf::from("/usr/share/code")],
        )
    }
}

/// `code` on PATH, then the app-bundle CLI, then whether the app itself exists. `is_file` / `is_dir` are injected for tests.
fn resolve_vscode(
    path_env: Option<&std::ffi::OsStr>,
    cli_candidates: &[PathBuf],
    app_dirs: &[PathBuf],
    is_file: impl Fn(&Path) -> bool,
    is_dir: impl Fn(&Path) -> bool,
) -> VscodeDetection {
    let name = if cfg!(target_os = "windows") { "code.cmd" } else { "code" };
    let on_path = path_env
        .into_iter()
        .flat_map(std::env::split_paths)
        .map(|dir| dir.join(name))
        .find(|candidate| is_file(candidate));
    match on_path.or_else(|| cli_candidates.iter().find(|candidate| is_file(candidate)).cloned()) {
        Some(path) => VscodeDetection::Cli { path: path.to_string_lossy().into_owned() },
        None if app_dirs.iter().any(|dir| is_dir(dir)) => VscodeDetection::AppOnly,
        None => VscodeDetection::NotFound,
    }
}

fn detect_vscode_cli() -> VscodeDetection {
    let local_app_data = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let (clis, apps) = vscode_app_locations(local_app_data.as_deref());
    resolve_vscode(std::env::var_os("PATH").as_deref(), &clis, &apps, Path::is_file, Path::is_dir)
}

/// Version of `VSCODE_EXTENSION_ID` in `code --list-extensions --show-versions` output (`publisher.name@1.2.3`).
fn parse_installed_extension_version(output: &str) -> Option<String> {
    output.lines().find_map(|line| {
        let (id, version) = line.trim().split_once('@')?;
        id.eq_ignore_ascii_case(VSCODE_EXTENSION_ID).then(|| version.to_string())
    })
}

fn require_vscode_cli() -> Result<PathBuf, String> {
    match detect_vscode_cli() {
        VscodeDetection::Cli { path } => Ok(PathBuf::from(path)),
        _ => Err("VS Code CLI not found".into()),
    }
}

/// The `.vsix` shipped in the app resources and its version (the app version it was stamped with), or `None` when
/// the build did not bundle it (`tauri dev`).
#[tauri::command]
fn bundled_vscode_extension(app: tauri::AppHandle) -> Option<BundledVscodeExtension> {
    let path = app.path().resolve(BUNDLED_VSIX_NAME, tauri::path::BaseDirectory::Resource).ok()?;
    path.is_file().then(|| BundledVscodeExtension {
        path: path.to_string_lossy().into_owned(),
        version: app.package_info().version.to_string(),
    })
}

#[tauri::command(async)]
fn detect_vscode() -> VscodeDetection {
    detect_vscode_cli()
}

#[tauri::command(async)]
fn vscode_installed_extension_version() -> Result<Option<String>, String> {
    let output = Command::new(require_vscode_cli()?)
        .args(["--list-extensions", "--show-versions"])
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(parse_installed_extension_version(&String::from_utf8_lossy(&output.stdout)))
}

/// `code --install-extension <bundled vsix> --force`. Returns the CLI's stderr on failure.
#[tauri::command(async)]
fn install_bundled_vscode_extension(app: tauri::AppHandle) -> Result<(), String> {
    let bundled = bundled_vscode_extension(app).ok_or("VS Code extension is not bundled with this build")?;
    let output = Command::new(require_vscode_cli()?)
        .args(["--install-extension", &bundled.path, "--force"])
        .output()
        .map_err(|error| error.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if stderr.is_empty() { format!("code exited with {}", output.status) } else { stderr })
    }
}

/// Kill `pid` and its descendants (depth-first). Unix only — desktop target.
fn kill_process_tree(pid: u32) {
    #[cfg(unix)]
    {
        if let Ok(output) = Command::new("pgrep")
            .args(["-P", &pid.to_string()])
            .output()
        {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for line in stdout.lines() {
                if let Ok(child) = line.trim().parse::<u32>() {
                    kill_process_tree(child);
                }
            }
        }
        let _ = Command::new("kill").args(["-9", &pid.to_string()]).status();
    }
}

fn reap_tracked_children(state: &TrackedChildPids) {
    let pids: Vec<u32> = match state.0.lock() {
        Ok(mut guard) => {
            let drained: Vec<u32> = guard.iter().copied().collect();
            guard.clear();
            drained
        }
        Err(_) => return,
    };
    for pid in pids {
        kill_process_tree(pid);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // GUI launches (Finder/Dock) get a minimal PATH; load the login shell's. No-op on Windows.
    let _ = fix_path_env::fix();


    #[cfg(debug_assertions)]
    {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env.development");
        let _ = dotenvy::from_path(path);
    }

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            // An isolated `HOA_HOME` run starts from a fresh window: the saved size/position is per identifier, shared by runs.
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(if std::env::var_os("HOA_HOME").is_some() {
                    tauri_plugin_window_state::StateFlags::empty()
                } else {
                    tauri_plugin_window_state::StateFlags::all()
                })
                .build(),
        )
        .manage(TrackedChildPids::default())
        .manage(ProviderStdins::default())
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), PageLoadEvent::Started) {
                reap_tracked_children(&webview.state::<TrackedChildPids>());
            }
        });

    #[cfg(debug_assertions)]
    {
        builder = builder.plugin(tauri_plugin_mcp_bridge::init());
    }

    builder
        .setup(|app| {
            // Debug/test builds only (like the MCP bridge), never release. Cleanup mode for the live-app launcher: remove one run's WebView profile and exit, with no window.
            #[cfg(debug_assertions)]
            if let Some(home) = std::env::var_os("HOA_REMOVE_WEBVIEW_PROFILE") {
                remove_isolated_profile(app.handle().clone(), PathBuf::from(home));
                return Ok(());
            }
            create_isolated_windows(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            atomic_replace_provider_state,
            bundled_vscode_extension,
            detect_vscode,
            greet,
            install_bundled_vscode_extension,
            kill_tracked_process_tree,
            path_state,
            spawn_antigravity_provider,
            write_provider_stdin,
            host_process_info,
            track_child_process,
            untrack_child_process,
            vscode_installed_extension_version
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                reap_tracked_children(&app_handle.state::<TrackedChildPids>());
            }
        });
}

/// Live-app test builds (`tauri:build:e2e`) declare their windows with `create: false` so this can give each one a
/// WebView profile of its own: `localStorage` and IndexedDB are otherwise shared by every run of one bundle identifier.
/// The profile follows `HOA_HOME`, so each isolated run gets a fresh, run-scoped store. Release builds create their
/// windows from config as usual and this does nothing.
fn create_isolated_windows(app: &tauri::App) -> tauri::Result<()> {
    let windows = app.config().app.windows.clone();
    for config in windows.iter().filter(|config| !config.create) {
        let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), config)?;
        match std::env::var_os("HOA_HOME") {
            Some(home) => {
                let home = PathBuf::from(home);
                // WKWebView has no data directory: macOS (>= 14) isolates by profile id; Windows and Linux by directory.
                #[cfg(target_os = "macos")]
                let builder = builder.profile_identifier(webview_profile_id(&home));
                #[cfg(not(target_os = "macos"))]
                let builder = builder.data_directory(home.join("webview"));
                builder.build()?;
            }
            None => {
                builder.build()?;
            }
        }
    }
    Ok(())
}

/// Removes the WKWebView profile `create_isolated_windows` made for `home` (it lives outside the run directory, in
/// `~/Library/WebKit`, so deleting the run does not remove it), then exits. Windows and Linux keep the profile inside
/// `home/webview`, which the launcher deletes with the run, so there is nothing to do there.
#[cfg(debug_assertions)]
fn remove_isolated_profile(app: tauri::AppHandle, home: PathBuf) {
    tauri::async_runtime::spawn(async move {
        #[cfg(target_os = "macos")]
        if let Err(error) = app.remove_profile(webview_profile_id(&home)).await {
            eprintln!("Could not remove WebView profile for {}: {error}", home.display());
            std::process::exit(1);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = &home;
        // `app.exit` tears the event loop down and crashed (SIGSEGV) with no window; nothing needs flushing here.
        std::process::exit(0);
    });
}

/// A stable 16-byte WebView profile id for one HOA home (FNV-1a over the path, two seeds).
#[cfg(target_os = "macos")]
fn webview_profile_id(home: &Path) -> [u8; 16] {
    let bytes = home.to_string_lossy();
    let hash = |seed: u64| {
        bytes
            .bytes()
            .fold(seed, |acc, byte| (acc ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3))
    };
    let mut id = [0u8; 16];
    id[..8].copy_from_slice(&hash(0xcbf2_9ce4_8422_2325).to_le_bytes());
    id[8..].copy_from_slice(&hash(0x8422_2325_cbf2_9ce4).to_le_bytes());
    id
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn webview_profile_ids_differ_per_home_and_are_stable() {
        let a = Path::new("/runs/a/.hoa");
        assert_eq!(webview_profile_id(a), webview_profile_id(a));
        assert_ne!(webview_profile_id(a), webview_profile_id(Path::new("/runs/b/.hoa")));
    }

    #[test]
    fn resolves_the_recorded_antigravity_command() {
        let home = Path::new("/home/operator/.hoa");
        let document = r#"{"schemaVersion":1,"active":{"version":"1.4.5","dir":"runtime/1.4.5"},"catalog":[{"version":"1.4.5","dir":"runtime/1.4.5","distribution":{"_tag":"binary","version":"1.4.5","platform":"linux-x86_64","archive":"https://dl.google.com/agy-extensions/a.zip","sha256":"aa","cmd":"agy_acp_server.par","args":["--uid="]},"state":{"_tag":"completed"}}]}"#;
        let spawn = resolve_antigravity_spawn(home, document).unwrap();
        assert_eq!(spawn.command, Path::new("/home/operator/.hoa/providers/antigravity-acp/runtime/1.4.5/agy_acp_server.par"));
        assert_eq!(spawn.args, vec!["--uid=".to_string()]);
        assert!(resolve_antigravity_spawn(home, &document.replace("agy_acp_server.par", "../../bin/sh")).is_err());
        assert!(resolve_antigravity_spawn(home, &document.replace("\"completed\"", "\"downloading\"")).is_err());
        assert!(resolve_antigravity_spawn(home, r#"{"active":null,"catalog":[]}"#).is_err());
        assert!(resolve_antigravity_spawn(home, "{nope").is_err());
    }

    #[test]
    fn accepts_only_provider_current_json() {
        let home = Path::new("/home/operator/.hoa");
        assert!(is_provider_current_json(home, Path::new("/home/operator/.hoa/providers/claude-agent-acp/current.json")));
        for bad in [
            "/home/operator/.hoa/settings.json",
            "/home/operator/.hoa/providers/claude-agent-acp/runtime/1.0.0/current.json",
            "/home/operator/.hoa/providers/../settings.json",
            "/home/operator/.hoa/providers/claude-agent-acp/../x/current.json",
            "/home/operator/.hoa/providers/Bad_Id/current.json",
            "/home/operator/.hoa/providers/current.json",
            "/etc/.hoa/providers/claude-agent-acp/current.json",
        ] {
            assert!(!is_provider_current_json(home, Path::new(bad)), "{bad}");
        }
    }

    #[test]
    fn path_state_tells_absent_from_inaccessible() {
        let root = std::env::temp_dir().join(format!("hoa-path-state-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let file = root.join("file");
        std::fs::write(&file, "x").unwrap();

        assert_eq!(path_state_of(&root), PathState::Present);
        assert_eq!(path_state_of(&file), PathState::Present);
        assert_eq!(path_state_of(&root.join("gone")), PathState::Absent);
        assert_eq!(path_state_of(&root.join("gone").join("deeper")), PathState::Absent);
        // A file where a directory should be: nothing is below it.
        assert_eq!(path_state_of(&file.join("child")), PathState::Absent);
        // Never guessed from a path the webview could have made relative.
        assert_eq!(path_state_of(Path::new("relative/path")), PathState::Inaccessible);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let locked = root.join("locked");
            std::fs::create_dir(&locked).unwrap();
            std::fs::write(locked.join("inside"), "x").unwrap();
            std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
            // Root ignores directory permissions, so only assert where the OS actually refuses.
            let refused = std::fs::metadata(locked.join("inside")).is_err();
            let state = path_state_of(&locked.join("inside"));
            std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).unwrap();
            if refused {
                assert_eq!(state, PathState::Inaccessible);
            }
        }
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn resolves_the_vscode_cli() {
        let name = if cfg!(target_os = "windows") { "code.cmd" } else { "code" };
        let bundle_cli = PathBuf::from("/app/bin/code");
        let app = PathBuf::from("/app");
        let path_env = std::env::join_paths(["/usr/local/bin", "/opt/bin"]).unwrap();
        let on_path = Path::new("/opt/bin").join(name);

        let with = |existing: Vec<PathBuf>, path_env: Option<&std::ffi::OsStr>| {
            let exists = |path: &Path| existing.iter().any(|e| e == path);
            resolve_vscode(path_env, &[bundle_cli.clone()], &[app.clone()], exists, exists)
        };
        // PATH wins over the app bundle.
        assert_eq!(
            with(vec![on_path.clone(), bundle_cli.clone()], Some(&path_env)),
            VscodeDetection::Cli { path: on_path.to_string_lossy().into_owned() }
        );
        // Minimal PATH (GUI launch): falls back to the app-bundle CLI.
        assert_eq!(
            with(vec![bundle_cli.clone()], None),
            VscodeDetection::Cli { path: bundle_cli.to_string_lossy().into_owned() }
        );
        // App present, no CLI.
        assert_eq!(with(vec![app.clone()], Some(&path_env)), VscodeDetection::AppOnly);
        assert_eq!(with(vec![], Some(&path_env)), VscodeDetection::NotFound);
    }

    #[test]
    fn parses_the_installed_extension_version() {
        let output = "ms-python.python@2024.1.0\nHarris-Miller.hoa-vscode@0.1.0\nother.ext@1.0.0\n";
        assert_eq!(parse_installed_extension_version(output), Some("0.1.0".to_string()));
        assert_eq!(parse_installed_extension_version("harris-miller.hoa-vscode-fork@1.0.0\n"), None);
        assert_eq!(parse_installed_extension_version(""), None);
    }
}
