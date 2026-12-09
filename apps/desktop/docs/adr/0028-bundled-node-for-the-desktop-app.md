# Bundled Node for the desktop app

**Amends [ADR 0017](./0017-user-installed-provider-runtimes.md): the "global Node >= 22 and npm for now" reliance no longer applies to the desktop app.**

The desktop app ships its own Node and npm (**Bundled Node**) and uses them for the Hub, for installing Provider runtimes, and for running Node-based Provider runtimes, so a user needs no system Node or npm. Packaged builds never use a system Node, even when one is installed: one known Node version, no "which Node?" ambiguity, and the Node prerequisite gate becomes a Bundled Node startup check on desktop. The VS Code extension is unchanged and still requires a global Node; the Hub and `~/.hoa` data stay shared and interchangeable between the two clients.

- **Private to HOA.** The Bundled Node is not put on agents' PATH. An MCP server a user configures through `npx` still needs the user's own Node, and Vendor CLIs (`claude`, `codex`, `cursor-agent`) stay user-installed.
- **Fails loudly.** If the Bundled Node cannot start (blocked by the OS or antivirus, damaged), a blocking error says so and asks the user to reinstall HOA. There is no fallback to a system Node, so there is only one runtime to reason about.
- **Webview cannot start it directly.** The Bundled Node has no shell scope; the webview can only call the Rust `spawn_bundled_node`, which accepts just `--version`, the vetted `npm` view/install operations on the two ACP adapter packages, the bundled hub launcher, and an installed adapter entry, and drops `NODE_OPTIONS`, `NODE_PATH` and `npm_config_*` from the environment. (Tauri shell scopes are looked up by name, so one sidecar entry cannot pin per-operation arguments.)
- **Version moves with the app.** The Node version is fixed per release; security patches arrive through the normal auto-update.
- **Dev builds use the contributor's system Node.** `tauri:dev` keeps the PATH Node; a local `tauri:build` exercises the shipped path.
- **No migration.** Provider runtimes already installed with a system npm keep working and now launch on the Bundled Node.

## Considered Options

- **Compile the app into one binary (the `pkg` approach in Tauri's Node sidecar guide):** rejected. HOA must run npm and launch adapters installed after build time, which a compiled single binary cannot do.
- **Pre-bundle the adapters and drop npm:** rejected for now. It would lose the in-app "Check for latest" install flow.
- **Use the system Node when present, bundle only as a fallback:** rejected. Two runtimes means two behaviours to support.

## Consequences

About 40-100 MB per platform for Node plus roughly 10-15 MB for npm, and on macOS the bundled Node is ad-hoc signed with the rest of the app (`bundle.macOS.signingIdentity: "-"`, with `Entitlements.plist` granting V8 its JIT). Developer ID signing and notarization are not set up yet; once they are, Gatekeeper will stop blocking the Bundled Node and the app on first launch. The webview has no shell scope for `node` in packaged builds (only `tauri dev` adds it, via `tauri.dev.conf.json` and `capabilities/dev-node.json`); packaged builds run it through `spawn_bundled_node`. Shipped for macOS arm64 and x64 and Windows x64.
