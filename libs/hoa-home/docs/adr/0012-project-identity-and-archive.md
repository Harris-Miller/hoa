# Projects have stable identity and can be archived

A Project has a stable id and a user-chosen name. Names need not be unique. Directory Projects are unique by cwd and the set of Additional directories, independent of order; Workspace projects retain their Workspace file identity. A Tracked session stores its Project and optional Workstream membership, so renames and directory edits do not move sessions between Projects.

Users can pin Projects and archive them instead of stopping tracking. Archive hides a Project from ordinary history and pickers, deactivates its active sessions locally, and retains its sessions, session pins and settings. Unarchive restores visibility without activating sessions. A Handoff defaults to the source Project but its destination picker can select another Project; the target follows that selection and retains the source Workstream when present.

This replaces path-derived membership and the JSON document decisions in ADRs 0004 and 0007–0011. The legacy documents are no longer read; their first-start import was removed in #594. See [Hub-owned state database](../../../../docs/adr/0005-hub-owned-state-database.md).
