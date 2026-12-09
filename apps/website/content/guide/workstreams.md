# Workstreams (experimental)

::: warning Experimental
Turn on **Settings › Workstreams › Experimental: Workstreams** to try this. It is off by default.
:::

A **Workstream** is a named collection of sessions that you create — for example, every session working on one feature, across Projects and agents.

- A session belongs to at most one Workstream.
- **Archiving** a Workstream archives its sessions.
- **Deleting** a Workstream orphans its sessions: they go back to the Sessions Page, untouched. A session with no Project has nowhere to go back to, so delete those sessions first.

## Default folders

From a Workstream's `⋯` menu, **Default folders…** sets a cwd and Additional directories for the Workstream. You can prefill them from a Project or choose folders directly; they do not have to match any Project.

- **New session** on the Workstream then starts there, with no Project picker. **New session in…** still lets you start in a Project instead, or, where your host has a folder picker, in **Choose a directory…** (any folder, with or without a Project).
- The default is a copy of the folders, not a link to a Project, so it keeps working if you rename, archive or delete the Project. Changing or clearing it never changes sessions that already exist.
- A session whose folders match no Project belongs to the Workstream with no Project and shows only on the Workstreams Page. It cannot be orphaned back to the Sessions Page.

## Two pages

With Workstreams on, HOA has two pages, switched from the page switcher:

| Page                 | Shows                                                                       |
| -------------------- | --------------------------------------------------------------------------- |
| **Sessions Page**    | Session History grouped by Project — only sessions that no Workstream owns. |
| **Workstreams Page** | Your Workstreams with their sessions, beside the selected session's chat.   |

Turning the setting off hides the page but keeps every Workstream and its sessions.
