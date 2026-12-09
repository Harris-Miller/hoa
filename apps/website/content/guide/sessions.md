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

Agents keep their own session stores. **Import** asks agents that support listing sessions for sessions in a Project's directory. Choose one to load and track it in HOA, including sessions started in a terminal. An archived session imports as archived. An agent must support loading a session to continue it in HOA.

### Pin, archive, delete

| Action      | Effect                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Pin**     | Shows the session once, in the Pinned section at the top, instead of in its Project group.                                           |
| **Archive** | Hides the session unless **Show archived** is on, and archives it with the agent too when the agent supports that. It stays tracked. |
| **Delete**  | Removes the session from HOA and, when supported, deletes it from the agent. Otherwise, the agent keeps its transcript.              |

Enter **bulk select** from the Session History header to check several rows — across Projects — and archive, unarchive or delete them together.

### Fork a session

When the agent supports it, use **Fork** above the composer to create a new session from the current session. The original session remains available.

## A session's folder

Every session has a working folder. It can also have **Additional directories** that a supported agent can access. A directory Project can set defaults for new sessions; changing those defaults does not change existing sessions. To change a tracked session's directories, choose **Directories…** in its menu. The change takes effect when the session is next activated.

A `.code-workspace` Project resolves its folders into a working folder and Additional directories. A Handoff defaults to the source session's Project and directories, but you can choose another destination.
