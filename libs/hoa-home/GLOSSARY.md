# hoa-home

Product filesystem home for Harness Orchestrating Agents (`~/.hoa`): the home for settings, provider runtimes, legacy documents and the Hub database.

## Language

**HOA home**:
The product directory `~/.hoa` under the OS user home — a scaling root for durable prefs and session artifacts, not the OS home itself.
_Avoid_: home directory, OS home, `$HOME` (when meaning this product dir)

**User settings**:
The user-mutable preferences file `settings.json` inside the HOA home.
_Avoid_: Settings document, config, configuration, session configuration, config option

**Always-hidden glob**:
A User settings `fd` exclude pattern (`alwaysHiddenGlobs`) always applied on Harness `fd` listings (New Session shallow picker and composer `@` recursive listing), in addition to the hardcoded `.git` exclude. Beats Show hidden — matching paths stay excluded when Show hidden is on. Not removable via Settings for `.git` itself.
_Avoid_: ignore glob, hide pattern, gitignore entry (when you mean this User settings field)

**Legacy tracked sessions document**:
Per-launch-target JSON document of tracked session snapshots, read only for first-start import.
_Avoid_: session index, session cache, live session list

**Legacy pinned sessions document**:
Per-launch-target JSON document of pinned sessions, read only for first-start import.
_Avoid_: Pin list, favorites

**Legacy projects document**:
JSON document of Projects and their default directories, read only for first-start import.
_Avoid_: tracked cwds, cwd history

**Legacy workstreams document**:
JSON document of Workstreams and their memberships, read only for first-start import.
_Avoid_: features file, groups file

**Experimental: Workstreams**:
User setting `workstreamsEnabled` in `settings.json` (off when unset). Gates the Workstreams Page and the Sessions Page hiding of owned sessions; Workstreams and their ownership persist while it is off.
_Avoid_: Features setting, Missions setting

**Config option index cache**:
Durable per-launch-target copy of the Config option index under `providers/<launchTarget>/config-option-index.json`, used to show choices while a Harness probes its agent.
_Avoid_: Provider catalog, session configuration

**Provider directory**:
`providers/<launch target>/` inside the HOA home — the single per-launch-target directory. Holds `runtime/<version>/` directories, the `current.json` Provider runtime document, and the Harness-owned files for that launch target (legacy session documents and the Config option index cache).
_Avoid_: adapter dir, harness dir

**Provider runtime document**:
`providers/<id>/current.json`: schema version, an **Active runtime** reference (version + provider-relative directory, or null) and a catalog of **Downloaded runtimes** with a discriminated download state (`downloading`, `completed`, `failed`, `pending-delete`) and the resolved npm/binary distribution. The active reference must point at a completed entry. Missing is distinct from malformed/unreadable (an error, never an instruction to seed or delete). Published through the Host's atomic replace.
_Avoid_: symlink, current pointer, install manifest

**Active runtime**:
The completed runtime `current.json` selects for launch. Re-read before every spawn; no file watching.

**Downloaded runtime**:
A completed catalog entry that is not active — an update waiting to be Installed. Superseded ones are deleted on Install; a failed deletion stays cataloged (`pending-delete`) and is retried at startup.

**Antigravity ACP home**:
Credential / profile directory `providers/antigravity-acp/home/` — value of `GEMINI_HOME` for managed Antigravity ACP. Distinct from the runtime binary tree. Credentials here are **not** shared with PATH `agy` / Gemini CLI logins.
_Avoid_: runtime dir, Gemini CLI home, `agy` login store

**Antigravity BROWSER helper**:
Capture-only script at `providers/antigravity-acp/browser-helper` — written and chmod'd here; set as controlled `BROWSER` for managed Antigravity ACP; prints an auth URL marker to stderr; does not open a browser (Host OpenUrl does).
_Avoid_: system browser, Host OpenUrl (when you mean the helper path)

## Package law

The Hub owns database I/O under the HOA home. Other home filesystem access goes through `@lib/hoa-home`; apps must not perform ad-hoc `FileSystem` I/O against that tree.

A path segment that comes from an id (Session id, Workstream id, Launch target, runtime version) must pass an allowlist schema, or be hashed. Reject a value that fails the schema. Do not strip characters from it (`sanitize-filename`): two different ids can then give the same name. Do not use `encodeURIComponent`: it does not change `..`. Today the Launch target (`LaunchTargetSchema`) and the runtime version (`isSafeRuntimeVersion`) follow this rule. All other paths in the HOA home are fixed names. No Session id is a path segment.
