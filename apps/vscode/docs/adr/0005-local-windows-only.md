# HOA runs only in local VS Code windows

The extension decides once at activation from `vscode.env.remoteName`: any non-empty value (SSH, WSL, dev container, tunnel, Codespaces) is a remote window and unsupported. Remote windows register the sidebar view but it renders a single static message ("HOA runs only in local VS Code windows" plus a hint to open the folder locally). No script runs in that webview, and the extension does not serve Host IPC, start the hub, spawn agents, capture startup OTEL env, or touch HOA home.

**Why:** the extension host in a remote window runs on the remote machine, so Host IPC, HOA home, agent CLIs and the loopback hub (the webview connects to `127.0.0.1`) would resolve against the wrong machine and silently misbehave. Local behavior is unchanged.

**Future:** remote support needs a deliberate design (where the hub and HOA home live, how the webview reaches them, and per-remote agent availability). Tracked separately from #563.
