# VS Code adds its Workspace cwd as a Project

_Superseded for current storage and membership by [ADR 0012](./0012-project-identity-and-archive.md) and the [Hub store ADR](../../../../docs/adr/0006-hub-store-over-clients.md). This record describes the legacy JSON design._

Supersedes the "Desktop only" rule of [ADR 0007](./0007-projects-replace-tracked-cwds.md): VS Code now writes `projects.json`, but only to add its Workspace cwd, the first time a session is tracked there (a Virtual session materializes, or an Import is confirmed) and the cwd is not already a Project.

- **Why.** Tracked sessions are keyed by cwd and desktop shows only Projects. Without the add, a session created in VS Code would be invisible on desktop; with it, both hosts see the same Tracked sessions for that folder.
- **Same safety as before.** Each change re-reads the file and applies only that change; an undecodable file is never overwritten (the add is skipped and logged, tracking still succeeds).
- **VS Code reads only the defaults from it.** It shows Tracked sessions for the Workspace cwd whether or not that cwd is a Project, so desktop Stop tracking does not hide them there; the one thing it reads is the Workspace cwd Project's default Additional directories (desktop ADR 0023), never the Project list.
- **Other folders and the workspace file never become Projects.** A multi-root workspace's other folders (Additional directories) and its `.code-workspace` file belong to each Tracked session (its record in the tracked sessions document), never to `projects.json`. The Project is exactly the Workspace cwd. Desktop can now add a `.code-workspace` file as a Workspace project and groups sessions stamped with that file under it; whether VS Code registers a saved workspace file itself as the Project is tracked in #502.
