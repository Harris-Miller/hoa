# Agent providers

HOA works with these coding agents:

| Agent           | What you need                                                       | Availability |
| --------------- | ------------------------------------------------------------------- | ------------ |
| **Codex**       | A Codex account. HOA downloads what it needs to run Codex.          | Available    |
| **Claude**      | A Claude account. HOA downloads what it needs to run Claude.        | Available    |
| **Antigravity** | The Antigravity CLI (`agy`, version 1.5.0 or newer) on your `PATH`. | Beta         |

<!--
| **Cursor**      | The Cursor CLI (`cursor-agent`) installed and on your `PATH`. | Beta         |

Cursor appears only in builds with its beta flag turned on.
-->

## Install an agent

Agents aren't bundled with HOA; you download the ones you want.

1. Open **Settings › Providers**. (The Providers window also opens the first time you start HOA.)
2. Choose an agent and download it.
3. Sign in if the agent asks you to.

The desktop app and the VS Code extension share downloads — install an agent once and it works in both.

## Update or remove an agent

In **Settings › Providers**, check for the latest version, download it, and select **Install** to use it. Installing restarts the provider and removes superseded runtimes. You can also remove the installed runtime.

## Antigravity

Antigravity runs the `agy` command-line tool, so HOA downloads nothing for it. Install the Antigravity CLI (version 1.5.0 or newer, which includes `agy acp`), then sign in with `agy acp --login` in a terminal and choose **Recheck** in Settings › Providers. If HOA reports that `agy` is too old, run `agy update`, then choose **Recheck**. If HOA reports that `agy` has no models for your account, run `agy -p hi` in a terminal to see why (for example, your Google account or project lacks access), fix that, then choose **Recheck**.
