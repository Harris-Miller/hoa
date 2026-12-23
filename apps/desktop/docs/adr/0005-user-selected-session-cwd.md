# User selects session cwd on create

`session/new` previously used the host process cwd (or `.` for the echo fixture). The Harness now requires the user to pick an absolute directory when creating a session and passes that as the ACP working directory. History entries carry that session cwd; the Session History UI groups by it.

ACP treats `cwd` as part of the session's filesystem identity — it must remain the primary working directory on later `session/load` / `session/resume`. User selection lets one agent connection own sessions across multiple projects instead of forcing every session into the Tauri host cwd.

## Considered options

- **Always host cwd (previous behavior):** simpler create dialog, but every session shares one project root and fights multi-cwd Session History grouping.
- **Default to last-used session cwd:** nicer create UX later; orthogonal to making cwd an explicit create input.

## Exception: moved and relocated sessions

A user who moves or renames a folder can save a **Reopen cwd** for a session (Relocate Project, Move sessions). HOA then sends it, not the original session cwd, on `session/load` and `session/resume`. ACP does not promise that an agent accepts a different `cwd` for an existing session, so this is enabled only for providers checked against their real runtime (transcript kept, and a relative file read in the requested folder, over both methods, in the same and in a fresh process): Claude (`claude-agent-acp` 0.119.2) and Codex (`codex-acp` 2.17.0). Antigravity and Cursor are not verified, so HOA does not ask them and says why. The original cwd is kept, so moving the session back there, or Restore original folder, clears the Reopen cwd, and nothing claims the agent's stored session changed.
