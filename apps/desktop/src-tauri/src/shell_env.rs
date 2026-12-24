//! GUI launches (Finder/Dock) get a minimal environment, so desktop imports the login shell's exports at startup.
//! Captured names and values are never logged.

use std::collections::HashMap;
use std::path::Path;
use std::process::Command;

/// Brackets the `env -0` records, so whatever the shell's startup and logout files print is ignored.
const MARK: &str = "_HOA_SHELL_ENV_";

/// The login shell's own session bookkeeping, plus the variable set below to run it.
const SHELL_STATE: [&str; 5] = ["_", "DISABLE_AUTO_UPDATE", "OLDPWD", "PWD", "SHLVL"];

/// The exports of `shell` run as an interactive login shell, or `None` if the capture failed.
fn capture(shell: &Path) -> Option<HashMap<String, String>> {
    let mut command = Command::new(shell);
    command
        .arg("-ilc")
        .arg(format!("printf '\\0{MARK}\\0' && env -0 && printf '{MARK}\\0'"))
        // Stops Oh My Zsh's update prompt from blocking startup.
        .env("DISABLE_AUTO_UPDATE", "true");
    if let Some(home) = std::env::var_os("HOME") {
        command.current_dir(home);
    }
    // ponytail: no timeout, as before; a shell startup file that never returns blocks launch.
    let output = command.output().ok().filter(|output| output.status.success())?;
    let mut records = output.stdout.split(|byte| *byte == 0);
    records.find(|record| *record == MARK.as_bytes())?;
    let mut exports = HashMap::new();
    for record in records {
        if record == MARK.as_bytes() {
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

/// What to set from `shell`: inherited values win, except `PATH`, which GUI launches get in a minimal form.
fn additions(mut shell: HashMap<String, String>, inherited: impl Fn(&str) -> bool) -> HashMap<String, String> {
    shell.retain(|key, value| {
        if key == "PATH" {
            !value.is_empty()
        } else {
            !inherited(key) && !SHELL_STATE.contains(&key.as_str())
        }
    });
    shell
}

/// Call before any thread starts: it mutates the process environment. A failed capture changes nothing.
pub fn import() {
    let fallback = if cfg!(target_os = "macos") {
        "/bin/zsh"
    } else {
        "/bin/sh"
    };
    let shell = std::env::var_os("SHELL").unwrap_or_else(|| fallback.into());
    if let Some(exports) = capture(Path::new(&shell)) {
        for (key, value) in additions(exports, |key| std::env::var_os(key).is_some()) {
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
        let captured = capture(&shell).expect("captured");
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
            assert_eq!(capture(&shell), None, "{name}");
            std::fs::remove_file(shell).unwrap();
        }
        assert_eq!(capture(Path::new("/nonexistent/hoa-shell")), None);
    }

    #[test]
    fn inherited_values_win_except_path() {
        let shell = env(&[
            ("PATH", "/shell/bin"),
            ("HOA_HOME", "/rc"),
            ("TOKEN", "t"),
            ("SHLVL", "1"),
            ("PWD", "/h"),
        ]);
        let added = additions(shell, |key| key == "PATH" || key == "HOA_HOME");
        assert_eq!(added, env(&[("PATH", "/shell/bin"), ("TOKEN", "t")]));
        assert_eq!(additions(env(&[("PATH", "")]), |_| true), env(&[]));
    }
}
