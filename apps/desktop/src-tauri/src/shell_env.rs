//! GUI launches (Finder/Dock) get a minimal environment, so desktop imports the login shell's exports at startup.
//! Captured names and values are never logged.

use std::collections::HashMap;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::Command;
#[cfg(target_os = "macos")]
use std::process::Stdio;

/// Brackets the `env -0` records, so whatever the shell's startup and logout files print is ignored.
const RECORD_MARKER: &str = "_HOA_SHELL_ENV_";

/// The login shell's own session bookkeeping: never an export the user meant for agents.
const SHELL_BOOKKEEPING: [&str; 4] = ["_", "OLDPWD", "PWD", "SHLVL"];

/// Set to `true` for the capture, so that exact value from the shell is ours, not the user's.
const PROBE_VAR: &str = "DISABLE_AUTO_UPDATE";

/// These steer the desktop app and its Hub (profile isolation, ADR 0008; host lifecycle), so only the launcher may set them.
const HOST_CONTROL: [&str; 6] = [
    "HOA_HOME",
    "HOA_HOST",
    "HOA_MCP_BRIDGE",
    "HOA_PEER_HOME",
    "HOA_REMOVE_WEBVIEW_PROFILE",
    "HOA_VSCODE_REMOTE_NAME",
];

const ENV_DUMP: &str = "/usr/bin/env -0";

/// macOS 12.2 and older have no `env -0`. Their system Perl writes the same records. `-T` ignores `PERL5OPT`.
#[cfg(target_os = "macos")]
const PERL_ENV_DUMP: &str = r#"/usr/bin/perl -T -e 'binmode STDOUT; print map {"$_=$ENV{$_}\0"} keys %ENV'"#;

#[cfg(target_os = "macos")]
fn environment_dump(env: &Path) -> &'static str {
    if Command::new(env)
        .arg("-0")
        .env_clear()
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
    {
        ENV_DUMP
    } else {
        PERL_ENV_DUMP
    }
}

/// The exports of `shell` run as an interactive login shell, or `None` if the capture failed.
/// `overrides` is added to the shell's environment (tests isolate `HOME` with it).
fn capture(shell: &Path, overrides: &[(&str, &Path)]) -> Option<HashMap<String, String>> {
    #[cfg(target_os = "macos")]
    let dump = environment_dump(Path::new("/usr/bin/env"));
    #[cfg(not(target_os = "macos"))]
    let dump = ENV_DUMP;
    capture_with(dump, shell, overrides)
}

fn capture_with(dump: &str, shell: &Path, overrides: &[(&str, &Path)]) -> Option<HashMap<String, String>> {
    let mut command = Command::new(shell);
    // csh and tcsh accept `-l` only as the sole flag, so they get the login convention instead: a `-` before argv[0].
    match shell.file_name().and_then(|name| name.to_str()) {
        Some(name @ ("csh" | "tcsh")) => command.arg0(format!("-{name}")).arg("-ic"),
        _ => command.arg("-ilc"),
    };
    command
        // Absolute paths: the shell's `PATH` may be empty or unset.
        .arg(format!(
            "/usr/bin/printf '\\0{RECORD_MARKER}\\0' && {dump} && /usr/bin/printf '{RECORD_MARKER}\\0'"
        ))
        // Stops Oh My Zsh's update prompt from blocking startup.
        .env(PROBE_VAR, "true")
        .envs(overrides.iter().copied());
    let home = overrides
        .iter()
        .find(|(key, _)| *key == "HOME")
        .map(|(_, value)| value.as_os_str().to_owned());
    if let Some(home) = home.or_else(|| std::env::var_os("HOME")) {
        command.current_dir(home);
    }
    // ponytail: no timeout, as before; a shell startup file that never returns blocks launch.
    let output = command.output().ok().filter(|output| output.status.success())?;
    let mut records = output.stdout.split(|byte| *byte == 0);
    records.find(|record| *record == RECORD_MARKER.as_bytes())?;
    let mut exports = HashMap::new();
    for record in records {
        if record == RECORD_MARKER.as_bytes() {
            return Some(exports);
        }
        // Non-UTF-8 entries are skipped: `std::env::vars` (the Host environment bridge) panics on them.
        if let Some((key, value)) = std::str::from_utf8(record).ok().and_then(|entry| entry.split_once('=')) {
            if !key.is_empty() {
                exports.insert(key.to_owned(), value.to_owned());
            }
        }
    }
    None
}

/// The variables to set from the shell's exports: inherited values win, except `PATH`, which GUI launches get in a
/// minimal form. An empty `PATH` exported by the shell is obeyed.
fn vars_to_import(mut exports: HashMap<String, String>, inherited: impl Fn(&str) -> bool) -> HashMap<String, String> {
    exports.retain(|key, value| {
        let key = key.as_str();
        key == "PATH"
            || !(inherited(key)
                || SHELL_BOOKKEEPING.contains(&key)
                || HOST_CONTROL.contains(&key)
                || (key == PROBE_VAR && value == "true"))
    });
    exports
}

/// Call before any thread starts: it mutates the process environment. A failed capture changes nothing.
pub fn import() {
    let fallback = if cfg!(target_os = "macos") {
        "/bin/zsh"
    } else {
        "/bin/sh"
    };
    let shell = std::env::var_os("SHELL").unwrap_or_else(|| fallback.into());
    if let Some(exports) = capture(Path::new(&shell), &[]) {
        for (key, value) in vars_to_import(exports, |key| std::env::var_os(key).is_some()) {
            std::env::set_var(key, value);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    /// An executable `/bin/sh` script standing in for the login shell. It is run as `<script> -ilc <command>`.
    fn fake_shell(name: &str, body: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("hoa-shell-{name}-{}", std::process::id()));
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        path
    }

    fn env(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn captures_multiline_and_equals_values_past_noisy_startup() {
        let shell = fake_shell(
            "noisy",
            "echo 'Welcome! A=not-an-export'\nprintf 'no newline'\nexport HOA_T_MULTI='one\ntwo' HOA_T_EQ='a=b='\n\
             /bin/sh -c \"$2\"\necho 'logout noise'",
        );
        let captured = capture(&shell, &[]).expect("captured");
        std::fs::remove_file(shell).unwrap();
        assert_eq!(captured.get("HOA_T_MULTI").map(String::as_str), Some("one\ntwo"));
        assert_eq!(captured.get("HOA_T_EQ").map(String::as_str), Some("a=b="));
        assert!(!captured.contains_key("A"));
    }

    #[test]
    fn a_failed_capture_yields_nothing() {
        for (name, body) in [
            ("exit", "exit 1"),
            ("silent", "echo A=1"),
            ("truncated", "printf '\\0_HOA_SHELL_ENV_\\0A=1\\0'"),
            ("status", "/bin/sh -c \"$2\"\nexit 3"),
        ] {
            let shell = fake_shell(name, body);
            assert_eq!(capture(&shell, &[]), None, "{name}");
            std::fs::remove_file(shell).unwrap();
        }
        assert_eq!(capture(Path::new("/nonexistent/hoa-shell"), &[]), None);
    }

    #[test]
    fn real_shells_read_their_startup_files_with_an_empty_or_unset_path() {
        let home = std::env::temp_dir().join(format!("hoa-shell-home-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        let shells = ["zsh", "bash", "sh", "dash", "ksh", "tcsh", "csh"].map(|name| Path::new("/bin").join(name));
        for (path_line, csh_path_line, expected) in [
            ("PATH=; export PATH", "setenv PATH ''", Some("")),
            ("unset PATH", "unsetenv PATH", None),
        ] {
            let sh_rc = format!("HOA_T_RC=rc; export HOA_T_RC\n{path_line}\n");
            for file in [".zshrc", ".profile"] {
                std::fs::write(home.join(file), &sh_rc).unwrap();
            }
            std::fs::write(home.join(".cshrc"), format!("setenv HOA_T_RC rc\n{csh_path_line}\n")).unwrap();
            for shell in shells.iter().filter(|shell| shell.exists()) {
                let captured = capture(shell, &[("HOME", &home), ("ZDOTDIR", &home)])
                    .unwrap_or_else(|| panic!("no capture from {}", shell.display()));
                assert_eq!(
                    captured.get("HOA_T_RC").map(String::as_str),
                    Some("rc"),
                    "{}",
                    shell.display()
                );
                assert_eq!(
                    captured.get("PATH").map(String::as_str),
                    expected,
                    "{}",
                    shell.display()
                );
            }
        }
        std::fs::remove_dir_all(home).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn an_env_without_dash_zero_still_captures_losslessly_with_no_path() {
        // Apple's older `env`: a usage error on stderr, nothing on stdout.
        let old_env = fake_shell("old-env", "echo 'env: illegal option -- 0' >&2\nexit 1");
        let home = std::env::temp_dir().join(format!("hoa-shell-old-env-home-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        for file in [".zshrc", ".profile"] {
            std::fs::write(
                home.join(file),
                "HOA_T_MULTI='one\ntwo=é'; export HOA_T_MULTI\nunset PATH\n",
            )
            .unwrap();
        }
        std::fs::write(home.join(".cshrc"), "unsetenv PATH\n").unwrap();
        for shell in ["zsh", "bash", "sh", "dash", "ksh", "tcsh", "csh"].map(|name| Path::new("/bin").join(name)) {
            if !shell.exists() {
                continue;
            }
            let captured = capture_with(
                environment_dump(&old_env),
                &shell,
                &[("HOME", &home), ("ZDOTDIR", &home)],
            )
            .unwrap_or_else(|| panic!("no capture from {}", shell.display()));
            assert!(!captured.contains_key("PATH"), "{}", shell.display());
            if !shell.ends_with("csh") && !shell.ends_with("tcsh") {
                assert_eq!(
                    captured.get("HOA_T_MULTI").map(String::as_str),
                    Some("one\ntwo=é"),
                    "{}",
                    shell.display()
                );
            }
        }
        std::fs::remove_file(old_env).unwrap();
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn inherited_values_win_except_path() {
        let exports = env(&[("PATH", "/shell/bin"), ("KEPT", "rc"), ("TOKEN", "t")]);
        let imported = vars_to_import(exports, |key| key == "PATH" || key == "KEPT");
        assert_eq!(imported, env(&[("PATH", "/shell/bin"), ("TOKEN", "t")]));
        assert_eq!(vars_to_import(env(&[("PATH", "")]), |_| true), env(&[("PATH", "")]));
    }

    #[test]
    fn shell_only_bookkeeping_probe_and_host_control_variables_are_not_imported() {
        let names = SHELL_BOOKKEEPING.iter().chain(&HOST_CONTROL).chain([&PROBE_VAR]);
        let exports = names.map(|name| (name.to_string(), "true".to_string())).collect();
        assert_eq!(vars_to_import(exports, |_| false), env(&[]));
        let intentional = env(&[(PROBE_VAR, "false"), ("HOA_CURSOR_BETA", "true")]);
        assert_eq!(vars_to_import(intentional.clone(), |_| false), intentional);
    }
}
