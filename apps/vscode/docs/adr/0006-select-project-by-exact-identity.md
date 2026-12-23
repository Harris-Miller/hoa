# VS Code selects its Project by exact identity

A VS Code window uses the directory Project matching its Workspace cwd's git repo primary checkout root (the cwd itself outside git; see [ADR 0007](../../../../docs/adr/0007-projects-keyed-by-git-repo-primary-checkout-root.md)) and an empty set of default Additional directories. This prevents defaults from another Project in the same folder from leaking into the window. Its new sessions instead use the window's other workspace folders as Additional directories.

When a session is first tracked, the window ensures that Project exists. An archived match still counts, and the window displays its sessions without unarchiving it. Membership uses the Project id. This supersedes the VS Code selection and defaults rules in [hoa-home ADR 0009](../../../../libs/hoa-home/docs/adr/0009-vscode-adds-its-workspace-cwd-as-a-project.md) and [desktop ADR 0023](../../../desktop/docs/adr/0023-project-default-additional-directories.md).

An existing directory Project at the exact Workspace cwd takes precedence over the repo-root Project when its default Additional directories are empty. This lets a window opened at an explicitly relocated Project's folder select that Project even inside another checkout.
