# Host runtime bind slot for shared Harness application state

Shared Backend Harness state lives in `@lib/orchestration/harness` and the window's Harness application state in `@lib/ui`, so desktop and the VS Code webview can import the same Atoms. Each Host calls `bindHostRuntime` to install its Live Host services before importing the Atoms. Keeping Atom exports in shared libraries avoids an import cycle between the Host and UI.
