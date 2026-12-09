# Read-side state files (`projectsState`, `workstreamsState`, `pinsState`) stay apart from their verb modules

Tracked sessions (`atoms/trackedSessions/`) read the Project, Workstream and pin atoms, while the verb modules (`projects.atoms`, `workstreams.atoms`, `pinnedSessions.atoms`, `workspaceFiles.atoms`) call into Tracked sessions. The atoms live in `*State.atoms.ts` files that import no verbs, so the import graph stays acyclic. `workspaceFilesAtom` lives in `projectsState.atoms.ts` for the same reason: while it sat in the verb module, `store.ts` imported it back into a cycle.

## Considered options

- **Fold each state file into its verb module:** rejected because it re-creates the entity to Tracked sessions import cycles; the stubs look like indirection but deleting them brings the cycle back.
- **Inject the state into Tracked sessions instead of importing it:** rejected as more wiring at every call site for the same effect as a one-way import.
