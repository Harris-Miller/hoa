# Handoff & subagents

::: warning Experimental
Turn on **Settings › Handoffs › Experimental: Handoff** to use Handoff. It's off by default. Subagents don't need it; they run on the local MCP hub, which the desktop app starts on its bundled Node (VS Code needs Node.js 22.16 or later).
:::

## Handoff

**Handoff** starts a new session with context from an existing session:

1. Choose **Handoff** on the session, then pick a mode, an agent, and its settings.
2. For Continue, Fresh start, or Second opinion, the current agent writes a handoff document summarizing where things stand. Implement plan uses an available plan file instead.
3. HOA starts a new session on the agent you picked and sends the handoff document or plan with the first prompt. The source Project and Additional directories are selected by default; you can change them.

Choose **Continue** to carry on the work, **Fresh start** for a clean context, or **Second opinion** for a review. For **Implement plan**, enter a plan file path or use the prefilled path when available. You can customize the other modes' instructions in **Settings › Handoffs**. Handoff links appear in both sessions, and **Nest Handoff targets** groups targets under their source in session lists.

If the source turn ends without submitting a valid document, HOA does not create a target. If delivery fails after the document is submitted, the source session offers a retry while HOA remains open.

## Subagents

An agent can ask HOA to start a subagent on any available agent, including the same agent. The subagent inherits the parent's working folder and Additional directories unless the request overrides them. HOA shows subagents nested under their parent and returns their results when they finish. Agents can also create their own native subagents.

## Troubleshooting

The Hub is a background process shared by the desktop app and VS Code. It stores shared state and handles Handoff and subagent requests. HOA needs it to access Projects and sessions. Common startup problems include:

- **Node isn't installed (VS Code)** — see [Getting started](./getting-started#install-hoa).
- **Another program uses its port** — set `hubPort` (or `devHubPort` for development builds) to a free port number in `~/.hoa/settings.json` and restart HOA.
- **A remote VS Code window** (SSH, containers) — HOA only runs in local windows.
- **Different HOA versions open at once** — HOA tells you which windows to close.

The Handoff setting takes effect immediately without restarting sessions.
