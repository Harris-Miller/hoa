# Projects & Session History

## Projects

A **Project** has a name and a folder, or a Workspace file. Create one with **New Project**; use the composer’s **Choose Project** to select an existing one. Projects are shared by every agent and by both the desktop app and VS Code.

Use **Archive** in a Project’s menu to hide it while keeping its sessions and settings. Turn on **Show archived** to find and unarchive it.

## Session History

**Session History** lists the sessions HOA owns a record of, grouped by Project:

- pinned Projects come first, followed by other Projects by name,
- inside a group, unarchived sessions come before archived ones, newest prompt first,
- every row shows which agent it runs on.

HOA remembers which Project and Pinned groups you've collapsed.

A session appears here when you create it in HOA (or a fork or Handoff creates it), or when you **Import** it.

### Import

Agents keep their own session stores. **Import** asks agents that support listing sessions for sessions in a Project's directory. Choose one to load and track it in HOA, including sessions started in a terminal. An archived session imports as archived. An agent must support loading a session to continue it in HOA.

### Pin, snooze, archive, delete

| Action      | Effect                                                                                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pin**     | Shows the session once, in the Pinned section at the top, instead of in its Project group.                                                                                                    |
| **Snooze**  | Unloads the session from its agent to free memory. It stays in Session History with its transcript, and clicking the row reactivates it. Shown only when the agent supports closing sessions. |
| **Archive** | Hides the session unless **Show archived** is on, and archives it with the agent too when the agent supports that. It stays tracked.                                                          |
| **Delete**  | Removes the session from HOA and, when supported, deletes it from the agent. Otherwise, the agent keeps its transcript.                                                                       |

Enter **bulk select** from the Session History header to check several rows — across Projects — and archive, unarchive or delete them together.

### Fork a session

When the agent supports it, use **Fork** above the composer to create a new session from the current session. The original session remains available. If the agent supports Additional directories, Fork opens a dialog where you can change the new session's directories first.

## Moved or renamed folders

If you use HOA in both desktop and VS Code, update them together. Close windows running the older version so the shared Hub can restart.

Move or rename the folder on disk first, then tell HOA (desktop app):

- **Relocate Project…** (in a Project's menu) points the whole Project at its new folder. Subfolders keep their relative paths, including missing subfolders, and external worktrees keep their paths. Open sessions in the desktop window reopen in the new folder if their agent supports it. One whose subfolder is missing at the new location keeps running where it is. HOA warns before stopping in-flight work.
- **Move sessions…** (in bulk select) moves just the checked sessions to one folder.

Before saving, Relocate Project shows the old and new Project folder, and Move sessions lists the sessions it will move. Saving records where each session reopens; it does not edit what the agent has stored, and bulk-moved sessions and sessions open in another window switch folders the next time they reopen. Claude and Codex can reopen a session in a different folder. Antigravity and Cursor are not verified to, so HOA will not ask them; to reopen such a session, choose **Restore original folder** in its row menu. That option appears on any moved session, keeps its Project, and works before the original folder is back.

## A session's folder

Every session has a working folder. It can also have **Additional directories** that a supported agent can access. A directory Project can set defaults for new sessions; changing those defaults does not change existing sessions. To change a tracked session's directories, choose **Directories…** in its menu, or use the directories button on the composer strip (available after the first prompt too). If the session is open and idle and its agent supports Additional directories, it reloads with the new list when you save. The composer button is disabled while a prompt, approval, question or subagent is running. Any other session picks up the change the next time it is activated.

A `.code-workspace` Project resolves its folders into a working folder and Additional directories. A Handoff defaults to the source session's Project and directories, but you can choose another destination.
