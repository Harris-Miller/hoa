# Projects & Session History

## Projects

A **Project** has a name and a folder, or a Workspace file. Create one with **New Project**; use the composer’s **Choose Project** to select an existing one. Projects are shared by every agent and by both the desktop app and VS Code.

Use **Archive** in a Project’s menu to hide it while keeping its sessions and settings. Turn on **Show archived** to find and unarchive it.

## Session History

**Session History** lists the sessions HOA owns a record of, grouped by Project:

- pinned Projects come first, followed by other Projects by name,
- inside a group, unarchived sessions come before archived ones, newest prompt first,
- every row shows which agent it runs on.

A session appears here when you create it in HOA (or a fork or Handoff creates it), or when you **Import** it.

### Import

Agents keep their own session stores. **Import** asks an agent which sessions it has for a Project's directory and lets you choose which ones HOA should track — so a session you started in a terminal can be continued in HOA. An archived session imports as archived.

### Pin, archive, delete

| Action      | Effect                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Pin**     | Shows the session once, in the Pinned section at the top, instead of in its Project group.                                           |
| **Archive** | Hides the session unless **Show archived** is on, and archives it with the agent too when the agent supports that. It stays tracked. |
| **Delete**  | The only way to remove a session completely. Asks for confirmation unless you turned that off in Settings.                           |

Enter **bulk select** from the Session History header to check several rows — across Projects — and archive, unarchive or delete them together.

## A session's folder

Every session works in one folder, chosen when you create it; it can't change afterwards. A Handoff defaults to the source session’s Project, but you can choose another destination.
