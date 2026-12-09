# Git worktree mechanics and edge cases (for GitHub issue #215, HOA worktree handling)

Scope: how to detect, map, create and clean git worktrees reliably, and where the complexity lies, for an app that manages worktrees under `~/.hoa/worktrees` and attributes chat sessions in them to the Project whose cwd is the main repo.

Conventions:

- "Local experiment" means I ran it myself on git 2.56.0 (macOS, APFS) in a throwaway repo under the session scratchpad. It is reproducible and has no URL. Source for these: [Local experiment, git 2.56.0 macOS].
- The git-scm manual page "last updated in 2.56.0" is the current manual: [git-worktree](https://git-scm.com/docs/git-worktree). The manual page does not say which version added which flag. Version claims below are cited to release notes, or to per-version manual pages where I checked them.
- Not tested on Windows or Linux. Windows behavior is marked as a gap wherever it matters.

---

## 1. How to map a worktree path back to its main repo (rev-parse, `worktree list`, `.git` file) and which is most robust

### Takeaway

(Can: map any existing path. Can't: map a missing path. Shouldn't: parse `.git`/`commondir` as primary, or compare default-format `--git-common-dir` output. Complexity: path canonicalization.) Use git itself, not file parsing, as the primary mapping: `git -C <path> rev-parse --path-format=absolute --git-common-dir` (the `--path-format=absolute` is mandatory, since the default is relative in the main checkout) gives the shared git dir (identical for the main checkout and every linked worktree). `git worktree list --porcelain -z` gives the full set, with the main worktree always first. Parsing the `.git` file's `gitdir:` line is a text-only fallback that works when git can't run, but not for a deleted worktree directory. Git resolves symlinks and (on macOS) case to canonical paths, so compare git's output to git's output, never to raw user-typed strings.

### Cited Findings

- `--git-common-dir` returns `$GIT_COMMON_DIR` if defined, else `$GIT_DIR`. `--show-toplevel` gives the top of the current working tree and is absolute by default. `--absolute-git-dir` is always canonical absolute. `--path-format=(absolute|relative)` controls the path-based options after it; for `--git-common-dir` the default is option-specific and can be relative to cwd. — [git-rev-parse](https://git-scm.com/docs/git-rev-parse)
- Manual says: "do not make any assumption about whether a path belongs to `$GIT_DIR` or `$GIT_COMMON_DIR`... Use `git rev-parse --git-path`". Each linked worktree has a private dir `$GIT_DIR/worktrees/<id>`; a `.git` file at the linked worktree top points to it, and `$GIT_COMMON_DIR` points back at the main `.git`. — [git-worktree DETAILS](https://git-scm.com/docs/git-worktree)
- Local experiment results (linked worktree `wt1` of repo `main`):
  - `.git` file contains `gitdir: <main>/.git/worktrees/wt1`.
  - `<main>/.git/worktrees/wt1/commondir` contains `../..` (relative).
  - `<main>/.git/worktrees/wt1/gitdir` contains `<abs>/wt1/.git`.
  - `--git-common-dir` WITHOUT `--path-format` is relative in the main checkout and absolute in linked worktrees (plain repo, git 2.56.0): main root -> `.git`; main subdir `sub/dir` -> `../../.git`; linked worktree root and subdir -> `<abs>/repo/.git`. With `--path-format=absolute` both return the same absolute path. A naive string compare of default output between a Project cwd (main checkout) and a session cwd (linked worktree) therefore fails. — [Local experiment]
  - `--git-common-dir` returned the same `.git` for the main checkout, a linked worktree, and a subdirectory of the linked worktree; `--show-toplevel` differs (worktree root vs main root); `--show-prefix` gives the subdir (`packages/web/`) for a monorepo-package cwd. — [Local experiment]
- Symlinks and aliases: `cd /tmp/.../wt1` (where `/tmp` -> `/private/tmp`) printed the `/tmp/...` path from `pwd` but `git rev-parse --show-toplevel` printed `/private/tmp/...`. A symlink to a worktree dir (`wt1link`) also resolved to the real path. — [Local experiment]
- Case-insensitive FS (APFS default): `cd wt/WT1` (wrong case) then `git rev-parse --show-toplevel` and `git worktree list` printed the real-case `wt1`. So git canonicalizes case on macOS. — [Local experiment]
- `git worktree list --porcelain`: records separated by blank lines; first attribute is always `worktree <path>`; attributes `HEAD <sha>`, `branch <ref>`, labels `detached`, `bare`, `locked [<reason>]`, `prunable <reason>`. "This format will remain stable across Git versions and regardless of user configuration. It is recommended to combine this with `-z`." Without `-z`, odd characters in paths/reasons are quoted per `core.quotePath`. — [git-worktree](https://git-scm.com/docs/git-worktree)
- Local experiment of `-z` output: NUL-terminated lines, and an empty line (second NUL) between records. A path with an embedded newline round-trips only under `-z`. — [Local experiment]
- The main worktree is first in `worktree list`. For a bare repo the first record is the bare dir with only the `bare` label (no HEAD/branch); linked worktrees of a bare repo report `--git-common-dir` = the bare dir, `--is-bare-repository` = false, and `--show-toplevel` = the worktree. — [Local experiment]
- Running `git worktree list` from any linked worktree lists all worktrees (shared admin data), so any worktree path can discover the main one. — [Local experiment]
- Main repo moved (`mv repo repo2`): `git` run inside the linked worktree fails with `fatal: gitfile does not point to a valid repository: <wt>/.git` (its `.git` file still names the old main path). From the main side everything looks healthy: `git worktree list` run in `repo2` lists the worktree at its real, unchanged path with no `prunable` flag. The broken link is worktree -> main only. `git worktree repair` run from `repo2` fixed it. — [Local experiment]
- Git version map (when each tool became available):
  - `worktree add/list/lock/move/prune/remove`: the 2.17.2 manual already documents `move` and `remove`. — [git-worktree v2.17.2 doc search result](https://googlers.googlesource.com/jrn/git/+/v2.17.2/Documentation/git-worktree.txt)
  - `worktree add` runs the `post-checkout` hook: Git 2.17 notes. — [2.17.0 release notes](https://github.com/git/git/blob/master/Documentation/RelNotes/2.17.0.adoc)
  - `list --porcelain` documented by 2.28 and `list` shows locked state in 2.30; `repair` is absent from the 2.28 manual and present in the 2.31 manual (so added in 2.29 or 2.30). — [2.28 manual](https://git-scm.com/docs/git-worktree/2.28.0), [2.31 manual](https://www.git-scm.com/docs/git-worktree/2.31.0), [2.30.0 notes](https://github.com/git/git/blob/master/Documentation/RelNotes/2.30.0.adoc)
  - Git 2.31: "`git worktree list` now annotates worktrees as prunable, shows locked and prunable attributes in --porcelain mode, and gained a --verbose option." — [2.31.0 notes](https://github.com/git/git/blob/master/Documentation/RelNotes/2.31.0.adoc)
  - Git 2.36: `-z` for `worktree list --porcelain`, because porcelain output "did not c-quote pathnames and lock reasons with unsafe bytes correctly"; `-z` without `--porcelain` is rejected. — [patch/notes thread](https://lore.kernel.org/all/xmqqk0c926zf.fsf@gitster.g/T/), [2.36.0 notes](https://sources.debian.org/src/git/1%3A2.50.1-0.1/Documentation/RelNotes/2.36.0.adoc)
  - Git 2.42: "`git worktree add` learned how to create a worktree based on an orphaned branch with `--orphan`." — [2.42.0 notes](https://github.com/git/git/blob/master/Documentation/RelNotes/2.42.0.adoc)
  - Git 2.48: worktree linkage with relative paths plus a repository extension so older git does not misread it. Current manual: `worktree.useRelativePaths` (default false) implies `extensions.relativeWorktrees`, "thus making it incompatible with older versions of Git"; `worktree add --relative-paths` and `repair --relative-paths` exist. — [2.48.0 notes](https://github.com/git/git/blob/master/Documentation/RelNotes/2.48.0.adoc), [git-worktree 2.54 manual](https://git-scm.com/docs/git-worktree/2.54.0)
- Relative-paths experiment (git 2.56.0): `worktree add --relative-paths` wrote `.git` as `gitdir: ../r4/.git/worktrees/wtrel`, wrote `<main>/.git/worktrees/wtrel/gitdir` as `../../../../wtrel/.git`, and set `extensions.relativeWorktrees = true`. Any parser of the `gitdir:` line must handle relative values, resolved against the `.git` file's dir. — [Local experiment]
- A real-world git-version hazard: Claude Code's docs say that before v2.1.302, "with git 2.56 or later" a stray `.git` file whose `gitdir:` path no longer leads to a valid repo produced a "could not be resolved" refusal. This is evidence that git's handling of stray/broken `.git` files changed around 2.56. — [Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)
- Submodules: the manual says "Multiple checkout in general is still experimental, and the support for submodules is incomplete. It is NOT recommended to make multiple checkouts of a superproject." — [git-worktree BUGS](https://git-scm.com/docs/git-worktree)

### Inferences

- Can: any path that exists on disk can be mapped to (a) its common git dir and (b) its main worktree path with 1-2 git calls. For a `git worktree list` call from any member, `records[0].worktree` is the main worktree (or the bare dir).
- Most robust mapping key: the canonical absolute common-git-dir returned by git (not a path string the user or the app typed). For the main repo path, derive via `worktree list` first record, or `dirname(common-dir)` only when the common dir is named `.git` (fails for bare repos, and for `GIT_DIR`-style separate-git-dir layouts via `git init --separate-git-dir` -- not tested).
- Normalize before comparing. On macOS git's output is already realpath-canonical (including case, per the experiment), so store/compare git-derived paths; if the app also stores user-supplied Project cwds, canonicalize those by running git on them or by `realpath`. Whether Node's `fs.realpath.native` returns on-disk case on APFS is untested (gap).
- Minimum git to target: `-z` needs 2.36. Without it, newline-in-path breaks parsing, which is rare. A floor of 2.36 gives `list --porcelain -z`, `prunable`, `locked`, `repair`, `move`, `remove`, `add --lock`. Features above that floor are optional: `--orphan` (2.42) is irrelevant for an agent worktree flow; relative paths (2.48) change the on-disk `gitdir` format and make the repo unopenable by older git, so the app should not enable `worktree.useRelativePaths` on a user's repo (shouldn't).
- Should not: parse `.git` or `commondir` files as the primary method (relative vs absolute forms, future formats); use them only for the fallback in Section 2.

### Gaps

- Windows path normalization (drive-letter case, 8.3 short names, `\\?\` prefixes, UNC) was not tested or sourced. I found no authoritative doc on how `git rev-parse --show-toplevel` normalizes 8.3 names; Git for Windows returns forward-slash paths (from general knowledge, not sourced here).
- Which git version added `--path-format`: the manual does not say; I believe about 2.31 (memory, unverified). Passing `--path-format=absolute` is mandatory for the mapping (see finding above); verify it on the chosen minimum git version.
- `core.worktree` / `GIT_DIR` / `GIT_WORK_TREE` / `--separate-git-dir` layouts were not tested.

---

## 2. Ownership of sessions whose worktree directory was deleted or moved: persist at creation vs derive on read

### Takeaway

(Can: derive ownership while the dir or main repo still exists. Can't: derive it from a deleted, pruned or moved-away path. Shouldn't: rely on derive-only. Complexity: stale links after repo moves.) You cannot ask git about a missing path (`git -C <missing> ...` fails with "cannot change to ... No such file or directory"). A deleted worktree also vanishes from `git worktree list` once pruned, but until pruned the main repo still holds a `prunable` entry with the worktree's old path in `.git/worktrees/<id>/gitdir`. So derive-on-read works only for the window before prune/gc, and for worktrees git still knows about; a persisted mapping written at creation (and at first discovery) is the only reliable way to keep ownership of sessions after the directory is gone. Use both: persist, and use derive as discovery/repair.

### Cited Findings

- Missing path: `git -C <deleted-worktree> rev-parse --git-common-dir` -> `fatal: cannot change to '<path>': No such file or directory`. — [Local experiment]
- After `rm -rf <worktree>`: from the main repo, `git worktree list --porcelain` still lists it with `prunable gitdir file points to non-existent location`; `.git/worktrees/<id>/gitdir` still holds the worktree's old path. `git worktree prune -v` removed the admin dir ("Removing worktrees/wtd: gitdir file points to non-existent location"); the branch it was on remained (`git branch --list`). — [Local experiment]
- Auto prune: deleted worktrees "will eventually be removed automatically (see `gc.worktreePruneExpire`)"; `git worktree prune --expire <time>` and `-n/--dry-run` exist. — [git-worktree](https://git-scm.com/docs/git-worktree/2.54.0)
- Lock: `git worktree lock [--reason]` writes a `locked` file in the entry dir; locked entries are not pruned/moved/removed. — [git-worktree](https://git-scm.com/docs/git-worktree)
- If the main repo is moved, the linked worktree's `.git` file still points at the old location and git inside the worktree fails; `git worktree repair` from the moved main repo (or from inside the moved worktree) re-links both directions. If the main repo is deleted entirely, the worktree's `.git` file still says `gitdir: <old>/.git/worktrees/<id>`; git fails with "gitfile does not point to a valid repository". — [git-worktree repair docs](https://git-scm.com/docs/git-worktree), [Local experiment]
- Moving a linked worktree without `git worktree move`: from the main repo the entry is `prunable`; running `git worktree repair` from inside the moved worktree fixed it ("repair: gitdir incorrect"). — [Local experiment]
- Pre-existing precedent: Claude Code stores the worktree binding in the session, and on resume handles a gone worktree by resuming in the launch dir and clearing the binding; it also records the transcript under the worktree's cwd. It refuses to re-enter a worktree whose git metadata resolves into the main checkout. — [Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)
- Codex stores a snapshot before deleting a managed worktree so a chat can be restored later; it keeps 15 recent managed worktrees by default, protecting pinned/in-progress ones; Codex worktrees default to detached HEAD under `$CODEX_HOME/worktrees`. — [Codex worktrees docs](https://learn.chatgpt.com/docs/environments/git-worktrees)
- Conductor puts workspaces at `~/conductor/workspaces/<repo name>/<workspace name>` and "The original repository checkout remains the project root". — [Conductor git worktrees](https://www.conductor.build/docs/concepts/git-worktrees)

### Inferences

Options and failure modes:

1. Persist at creation only (session or worktree record holds `{worktreePath, projectId, repoCommonDir, branch, baseRef}`):
   - Pro: survives deletion, moves, repo removal, prune. No git call needed to list sessions.
   - Con: blind to worktrees created outside the app (agent ran `git worktree add`, user CLI, VS Code, other apps); goes stale if the project cwd moves; if the Project is deleted/re-created it gets a new id. Does not protect against a session whose cwd later changes by `cd`.
2. Derive on read (at session load, run `git worktree list` from the Project cwd and match session cwd, or `rev-parse` the session cwd):
   - Pro: catches everything git knows, including agent/CLI/VS Code-created worktrees.
   - Con: fails for deleted/pruned/moved worktrees, for a missing main repo, for slow/hung git (network FS), costs a process spawn per session/project, and can mis-attribute if two Projects share one repo (see Section 3). Git is not available if user removed it.
3. Both (recommended shape):
   - Persist the mapping the first time a session is seen in a worktree (whether created by app or discovered), keyed by session id, storing the canonical common-git-dir and main worktree path at that time.
   - On read, prefer the persisted mapping; use derive to (re)discover for sessions with no mapping. Caveat: once the main repo moves, git run from the session's worktree cannot find the new main path (the `.git` file is stale and git fails). Refreshing the stored main path only works if you already know the new main location, e.g. from the Project cwd after the user re-points it; then run `git worktree repair` from the main repo, after which `worktree list` is authoritative again.
   - Text fallback when git can't run on the worktree dir (but the dir exists): read `.git` `gitdir:` line, strip `/worktrees/<id>` to get the main `.git`. Handle relative `gitdir:` (2.48+).
   - For a deleted dir whose main repo still exists: scan `worktree list --porcelain` for a `prunable` record whose path equals the session cwd to confirm membership before prune; after prune only the persisted mapping can answer.

- "Discovery vs ownership by creation": an app-created worktree is under `~/.hoa/worktrees` by construction, so path prefix plus persisted record is enough. Discovered worktrees (outside `~/.hoa/worktrees`) should be attributed (read-only attribution) but the app should refuse destructive operations (remove, branch delete) on them. That is a policy call, not a git fact.
- Orphans: when the repo is deleted, an app worktree dir still exists with a dead `.git` file; git commands fail. The app can identify it from its own persisted record and offer plain directory deletion (not `git worktree remove`).

### Gaps

- No source found describing how other desktop apps (Conductor, Codex) persist worktree-to-project mapping internally beyond what is quoted; internal schemas not documented.
- Behavior of `gc.worktreePruneExpire` default (documented as 3 months in the git-config manual, from my memory, not verified here because the git-config page fetch truncated before that section).

---

## 3. Ownership edge cases (multiple cwds, shared repos, subdirs, nested repos, bare layouts, moves, forks)

### Takeaway

Key attribution on the canonical common-git-dir (repository identity), and treat the Project cwd as a path-in-repo, not as the repo itself. Most edge cases fall out of that: a Project cwd that is itself a worktree or a monorepo subdirectory maps to the same common dir; two clones of the same remote have different common dirs and must not share ownership. The hard ones are two Projects on one repo (ambiguity) and Projects with multiple cwds.

### Cited Findings

- Two separate clones of the same remote have different common git dirs (`cloneA/.git` vs `cloneB/.git`), so identity by common dir does not conflate them. — [Local experiment]
- A monorepo-package cwd (`repo/packages/web`) gives `--show-toplevel` = repo root, same `--git-common-dir`, and `--show-prefix` = `packages/web/`. — [Local experiment]
- A Project cwd that is itself a linked worktree reports the same common dir as the main repo; `git worktree list` from it lists the main repo first. — [Local experiment]
- A worktree created from inside another linked worktree is recorded in the same shared admin dir and shows up in the main repo's `worktree list`. — [Local experiment]
- Bare repo + worktrees layout: first `worktree list` record has only the `bare` label; there is no "main checkout". — [Local experiment], [git-worktree](https://git-scm.com/docs/git-worktree)
- Submodules: a linked worktree of a superproject gets empty submodule dirs until `git submodule update --init`; `worktree remove` and `move` refuse a worktree containing submodules without `--force` ("working trees containing submodules cannot be moved or removed" in my run for remove without force); manual: submodule support "incomplete". `--show-superproject-working-tree` identifies a submodule's parent. — [Local experiment], [git-rev-parse](https://git-scm.com/docs/git-rev-parse), [git-worktree](https://git-scm.com/docs/git-worktree)
- `includeIf "worktree:..."` in git config matches only the realpath-resolved worktree location, so a symlinked path may not match. — [git-config](https://git-scm.com/docs/git-config)
- Claude Code shares project-scoped permission approvals and some config from the main checkout with every linked worktree of the repo, and treats worktrees under `.claude/worktrees/` specially vs ones made with `git worktree add`. — [Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)

### Inferences

- Project with multiple cwds: each cwd resolves independently to a common dir; attribution of a session cwd should check "is this session's common dir equal to the common dir of any cwd of the Project". If the cwds sit in different repos the Project owns sessions from several repos, which is fine; the stored mapping should record which cwd/repo it matched.
- Two Projects whose cwds are the same repo (or one is a subdir, one is the root): same common dir matches both. Needs a deterministic tie-break rule, for example "exact cwd match > ancestor-prefix match > worktree membership", then "most specific cwd wins", then "oldest Project"; or surface the ambiguity. Git cannot decide this. This is the main ambiguity to specify in the AC.
- Project cwd is a subdirectory (monorepo package): attribute by repo identity, but decide whether a session whose cwd is in the sibling package of the same repo belongs. For a session in a worktree, compute `show-prefix` of the Project cwd relative to its repo root and re-apply it inside the worktree (`<worktree>/<prefix>`) to check "same package". That is a product decision.
- Project cwd is a worktree itself: normalize to common dir; do not treat the worktree's own path as the "repo". A worktree Project should either be folded into the main-repo Project or stay separate, deliberately.
- Nested repos/submodules: `rev-parse` from inside a submodule returns the submodule's own repo; do not climb above the nearest repo. Do not auto-create worktrees of superprojects with submodules without surfacing the manual's warning.
- Bare repo layout: the Project cwd may be the bare dir or one of its worktrees; main path is the bare dir, which is not a usable cwd for an agent. Treat as supported only for attribution, or exclude.
- Repo moved/renamed: persisted absolute paths break; common dir identity changes if keyed by path. A stable repo identity is not provided by git (there's no repo UUID); options are path-based with repair, or store the root commit sha(s) plus remote URL as a secondary hint (not sourced; judgment). Do not use the remote URL as the identity: two clones share it and must not share ownership.
- Forks/clones: use common-dir identity, never remote URL or root-commit hash alone, as the key.
- Discovery of agent-made worktrees inside the Project cwd: Claude Code creates worktrees at `<repo>/.claude/worktrees/<name>` ([Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)), i.e. under the Project cwd. Keying on the common dir attributes them correctly; a naive "session cwd is under Project cwd" ancestor-path check also gets it right, but by accident (they are linked worktrees, not the main checkout), and it would misattribute worktrees outside the Project cwd.
- Tags: Can: attribute any existing worktree via common dir. Can't: let git decide Project ambiguity or recover identity of a deleted repo. Shouldn't: key on remote URL or path strings. Complexity: tie-breaking, multi-cwd Projects, moved repos.

### Gaps

- Not tested: `git init --separate-git-dir`, `core.worktree`, `GIT_DIR` in the env, `submodule` that is itself a worktree host, repos on network/removable volumes.
- No sourced evidence on how common tools resolve the "two Projects, one repo" case.

---

## 4. Creating worktrees: branch states, base ref, naming/collision strategy, paths, hooks, sparse, LFS

### Takeaway

`git worktree add` is simple but has sharp edges the app must pre-check or handle: a branch can be checked out in only one worktree; `-b` refuses existing branches; `origin/<x>` as base silently sets upstream tracking to that remote branch; the target path must not exist (or be an empty dir); parallel adds to the same path can corrupt admin state; Windows path length; the `post-checkout` hook runs; and nothing gitignored comes along.

### Cited Findings

- Branch already checked out: `git worktree add ../wt2 feat/x` -> `fatal: 'feat/x' is already used by worktree at '<path>'`; the main branch behaves the same. `--force` overrides (and "To add a missing but locked worktree path, specify `--force` twice"). — [Local experiment], [git-worktree](https://git-scm.com/docs/git-worktree)
- `-b <new>` "refuses to create a new branch if it already exists"; `-B` resets it. `--detach` makes a detached HEAD worktree. `--lock` locks at creation "without a race condition". `--guess-remote`/`worktree.guessRemote` bases a new branch on a unique matching remote-tracking branch. — [git-worktree](https://git-scm.com/docs/git-worktree)
- Base from remote: `git worktree add -b feat/t ../wtt origin/main` printed `branch 'feat/t' set up to track 'origin/main'`; `--no-track` avoids it. — [Local experiment]
- Branch names with slashes are accepted (`feat/slash/deep`), so the branch name is not a safe single path segment. — [Local experiment]
- Branch name validity: git rejects `feat/../evil`, `../evil`, `a/b.lock`, `-evil` via `git check-ref-format --branch` (exit 128). — [Local experiment]
- Target dir: add into a non-empty existing dir fails (`'../occupied' already exists`); an existing empty dir is accepted. — [Local experiment]
- Hooks: `post-checkout` runs on `worktree add` (args: all-zero old sha, new sha, flag 1; cwd = the new worktree). Git 2.17 added this. The hook ran in the new worktree's cwd. — [Local experiment], [2.17.0 notes](https://github.com/git/git/blob/master/Documentation/RelNotes/2.17.0.adoc)
- Gitignored and untracked files (`.env`, `node_modules`) are not present in a new worktree: only tracked files plus `.gitignore` were there. — [Local experiment]
- Sparse checkout: `git sparse-checkout set` inside a linked worktree turned on `extensions.worktreeConfig=true` for the repo and `core.sparseCheckout` per-worktree. The manual says `core.sparseCheckout` "should not be shared, unless you are sure you always use sparse checkout for all worktrees", and "Older Git versions will refuse to access repositories with this extension." — [Local experiment], [git-worktree](https://git-scm.com/docs/git-worktree)
- Claude Code defaults: creates under `<repo>/.claude/worktrees/<name>` on branch `worktree-<name>`, branches from the repository default branch on the remote (`worktree.baseRef = "fresh"`, with a fetch of `origin/HEAD` if not fetched in the last 24h, capped at 5 s, never prompts, falls back to local `HEAD`) or from local `HEAD` (`"head"`); worktree creation fails if `.claude`, `.claude/worktrees` or the worktree dir is a symlink; checkout runs with `GIT_NO_REPLACE_OBJECTS=1`; it skips the repository's own filter drivers, so repos using `git lfs install --local` end up with LFS pointer files (fix: `git lfs pull`). — [Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)
- Codex: worktrees under `$CODEX_HOME/worktrees` on detached HEAD "so Codex can create several without adding branches"; a branch checked out in a worktree can't also be used by the local checkout. — [Codex worktrees docs](https://learn.chatgpt.com/docs/environments/git-worktrees)
- Conductor: new branch per workspace, based on the configured base branch after fetching `origin`, "a new workspace always starts from the latest remote commit"; "A branch can only be checked out in one workspace at a time". — [Conductor workspaces and branches](https://www.conductor.build/docs/concepts/workspaces-and-branches)
- Windows path length: Git for Windows has long-path support off by default (`core.longpaths`), the 260-char limit comes from Windows `MAX_PATH`; libgit2 docs say `core.longpaths` only affects working-directory paths, the `.git` folder and repo path must stay within 260. — [Git for Windows FAQ](https://gitforwindows.org/git-cannot-create-a-file-or-directory-with-a-long-path), [Microsoft maximum file path](https://learn.microsoft.com/en-us/windows/win32/fileio/maximum-file-path-limitation), [libgit2 win32-longpaths](https://sources.debian.org/src/libgit2/1.9.2%2Bds-6/docs/win32-longpaths.md). The "disabled by default" claim comes from a community gist surfaced in search results (not fetched, not official git docs): [gist](https://gist.github.com/tmarwen/75f29828259efcf473a8); treat as unverified against git-config docs.

### Inferences

- Can: create a worktree on a new branch from a chosen base (`git worktree add -b <branch> <path> <base>`) in one call, or detached (`--detach <base>`). Can lock at creation (`--lock`) so concurrent cleanup can't remove it (mirrors what Claude Code does).
- Can't: put the same branch in two worktrees without `--force` (don't use `--force`: two checkouts of one branch let one clobber the other's index/HEAD semantics, per git's refusal). If the requested branch is checked out elsewhere (main repo or another worktree), the app must either (a) create a new branch off it, (b) hand off (user switches the main checkout), or (c) use detached HEAD. Conductor and Codex both choose "one place at a time" and explain it to the user.
- New branch from base: decide between `origin/<default>` (fetch first, like Claude Code/Conductor) and local default/HEAD. Fetch can fail offline, needs a timeout and no interactive credential prompt (Claude Code does this; set `GIT_TERMINAL_PROMPT=0` -- my suggestion, not sourced). Pass `--no-track` or set the upstream deliberately, otherwise `git push` from the new branch targets `origin/main` tracking.
- Naming under `~/.hoa/worktrees`: use a repo key + sanitized branch/slug, never the raw branch name as a path (slashes create nesting, `..`/absolute components are traversal; Windows reserves characters and names). A workable shape is `<repo-slug>-<short-hash-of-common-dir>/<slug>-<short-id>`, with a short unique suffix to make collisions impossible and keep Windows paths short. Persist the mapping slug <-> branch; do not rely on reversing the path.
- Detached HEAD: avoids the "branch checked out elsewhere" error and branch clutter (Codex does this), but commits made there are only held by the worktree's HEAD reflog; see Section 6.
- Hooks: any `post-checkout` hook runs on add (repo hooks can be slow or interactive; consider `-c core.hooksPath=/dev/null` only if you accept skipping husky/LFS hooks, a trade-off, not a recommendation). Claude Code's choice to disable repo-config filter drivers for security means LFS content may be pointer files.
- Sparse checkout / submodules / LFS: all add work. Minimum bar: detect and warn, don't try to replicate. Sparse flips on `extensions.worktreeConfig` which breaks older git for the user's repo.

### Gaps

- `git worktree add` behavior with partial clones / promisor remotes (Claude Code documents an error for this, not reproduced here).
- Windows: reserved names, case-collision of branch slugs on case-insensitive FS (e.g. `Fix` vs `fix`), junctions; not tested.
- Whether git guarantees `worktree add` is atomic on failure: my race test shows it is not (Section 7).

---

## 5. Untracked and gitignored files (`.env`, `node_modules`, build caches): what other tools do, and the cost of duplication in a pnpm monorepo

### Takeaway

Everyone converges on "worktree = tracked files only; copy a short allowlist of gitignored files; run a setup script for installs". The `.worktreeinclude` file (gitignore syntax, only files that are also gitignored are copied) is the de facto convention shared by Claude Code, Codex and Conductor. Symlinking `node_modules` is a known trap; with pnpm the duplication cost is mostly the per-worktree `node_modules` tree of symlinks/hard links rather than full copies.

### Cited Findings

- Claude Code: "A worktree is a fresh checkout... To carry gitignored files such as `.env` into every new worktree automatically, add a `.worktreeinclude` file." Uses `.gitignore` syntax; "Only files that match a pattern and are also gitignored are copied, so tracked files are never duplicated." Applies to `--worktree`, subagent worktrees and desktop-app worktrees; not processed when a `WorktreeCreate` hook replaces creation. Dependencies are installed by asking Claude or running project setup in the worktree. — [Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)
- Claude Code on exit: gitignored files do not count as "work", so "you can lose them at exit". — same source.
- Codex: "Ignored files such as `.env` don't copy automatically. You must list them in `.worktreeinclude`"; local environments run setup scripts for new worktrees; handoff does not move ignored files unless listed. — [Codex worktrees docs](https://learn.chatgpt.com/docs/environments/git-worktrees)
- Conductor: "Git does not automatically bring along untracked or gitignored local files from your main checkout"; copies gitignored files specified via `.worktreeinclude`-style patterns "only if Git already ignores them"; setup script "prepares a new workspace after Git checks out the tracked repository files" (example `cp "$CONDUCTOR_ROOT_PATH/.env" .env` then `pnpm install`); archive script "runs before Conductor archives a workspace"; env vars `CONDUCTOR_ROOT_PATH`, `CONDUCTOR_WORKSPACE_PATH`, `CONDUCTOR_PORT` (ten ports per workspace). — [Conductor git worktrees](https://www.conductor.build/docs/concepts/git-worktrees), [Conductor scripts](https://www.conductor.build/docs/reference/scripts)
- pnpm: content-addressable store; project files are "hard-linked or cloned (copy-on-write) from that single place"; top-level `node_modules` has symlinks into `node_modules/.pnpm`; falls back to copying only when the filesystem supports neither hard links nor clones (`packageImportMethod`). — [pnpm motivation](https://pnpm.io/motivation)
- In my experiment gitignored `.env` and `node_modules/` in the main repo were not present in the new worktree. — [Local experiment]

### Inferences

- Can: copy an allowlist (`.worktreeinclude`-compatible, reusing the same file means users already configured for Claude Code/Codex/Conductor get it free) after `worktree add`. Needs a policy for symlinks inside matched paths, huge files, and files outside the repo.
- Shouldn't: auto-copy all gitignored files (`node_modules`, build output, secrets of unknown sensitivity, other agents' caches); don't symlink `node_modules` into the worktree (a shared mutable dir breaks per-branch dependency versions and pnpm's relative symlinks; not sourced, judgment).
- pnpm cost: a fresh `pnpm install` in a new worktree is fast and cheap on disk if the pnpm store is on the same filesystem as `~/.hoa/worktrees` (hard links); cross-volume (e.g. Windows other drive) degrades to copy. The pnpm page does not state per-drive store behavior (gap). Per-worktree `node_modules` still costs inodes and time; measure on the actual HOA monorepo before deciding on "setup script on create" vs "on demand".
- Where complexity lies: running a user-supplied setup script is arbitrary code execution (trust prompt, env scrubbing, timeout), failure modes (script fails -> worktree half-ready), and progress UI.

### Gaps

- Exact `.worktreeinclude` matching semantics in Codex/Conductor vs Claude Code (only Claude Code's are documented in detail here).
- No measured numbers for HOA's own node_modules size or pnpm hard-link behavior on APFS/NTFS.

---

## 6. Cleanup: remove, prune, lock, dirty/unmerged state, branch deletion, disk usage, orphans

### Takeaway

(Can: safely remove clean worktrees. Can't: have git warn about unmerged detached-HEAD commits. Shouldn't: `--force` or `branch -D` without consent. Complexity: deciding what archive means for unmerged work.) `git worktree remove` is the safe path (refuses dirty and locked; won't touch the main worktree), but it does not delete the branch, does not warn about detached-HEAD commits, and refuses worktrees with submodules without `--force`. The app must decide per case what "archive/delete session" means: keep, snapshot, or discard, and must check state itself before using `--force`.

### Cited Findings

- `remove`: "Only clean worktrees (no untracked files and no modification in tracked files) can be removed. Unclean worktrees or ones with submodules can be removed with `--force`. The main worktree cannot be removed." Locked needs `--force` twice. — [git-worktree](https://git-scm.com/docs/git-worktree)
- Local experiment: dirty remove -> `fatal: '../wt1' contains modified or untracked files, use --force to delete it`. Locked remove -> `fatal: cannot remove a locked working tree, lock reason: usb drive; use 'remove -f -f' to override or unlock first`. — [Local experiment]
- Branch remains after worktree removal/prune; `git branch -D <branch>` while the branch is checked out in a worktree fails: `error: cannot delete branch 'feat/slash/deep' used by worktree at '<path>'`; after removal, `git branch -d unm` for an unmerged branch fails (`not fully merged`) while `-D` forces. — [Local experiment]
- Detached HEAD worktree: committed work then `git worktree remove` succeeded with no warning and left only a dangling commit (`git fsck --lost-found` showed it). — [Local experiment]
- Worktree with submodules: `remove` without `--force` fails. — [Local experiment]
- Manual `rm -rf` of a worktree leaves it `prunable`; `git worktree prune` cleans admin data; `git gc` prunes automatically after `gc.worktreePruneExpire`. `lock` is meant for worktrees on removable/network volumes. — [git-worktree](https://git-scm.com/docs/git-worktree)
- Claude Code cleanup rules at exit: removes a clean unnamed worktree and its branch automatically; for worktrees with changed/untracked files, uncommitted submodule work, or new commits it prompts to keep/remove; "Removing deletes the worktree directory and its branch, along with all the work in them"; if it can't verify state it prompts rather than removes. A periodic sweep removes subagent/background worktrees older than `cleanupPeriodDays` unless they hold work or the worktree was created outside `.claude/worktrees/`. Claude Code takes a `git worktree lock` on creation so concurrent cleanup can't remove it, and its sweep releases stale locks it set itself but never user locks. On Windows removal deletes only a junction/symlink, not its target. — [Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)
- Codex: keeps 15 managed worktrees by default, snapshots before deleting, protects pinned/in-progress. — [Codex worktrees docs](https://learn.chatgpt.com/docs/environments/git-worktrees)

### Inferences

- Safe-delete algorithm (suggest for AC): (1) `git -C <wt> status --porcelain=v2 -z --untracked-files=all` (dirty?), (2) compare branch tip with upstream/base (`rev-list --count <base>..<branch>`, or `branch --merged`) for unmerged commits; for detached HEAD compare HEAD against all refs (`branch --contains`) because git gives no warning, (3) only then `git worktree remove` without `--force`; use `--force` only after explicit user consent. (4) delete the branch with `-d` only if the app created it and it is merged; never `-D` silently.
- Archive vs delete: archiving a session can keep the worktree (disk cost) or snapshot-then-delete (Codex model) or just remove if clean. Unmerged work is the data-loss case; commits on a branch survive worktree removal, commits on detached HEAD do not.
- Disk usage: each worktree is a full working copy plus its own `node_modules`; need a retention cap (Codex: 15 default) and a size display. Not sourced beyond the Codex default.
- Orphans after repo deletion: `git worktree remove` can't run (no repo); fall back to deleting the dir under `~/.hoa/worktrees` after verifying it is under that root (Section 8). If the main repo exists but the dir was deleted by hand, `git worktree prune` from the main repo, or leave to gc.
- Locks: apply `--lock` for in-use sessions (as Claude Code does) so another tool or `git gc` won't prune/move it; unlock before removal, and distinguish app-set locks from user-set locks (record the reason string, e.g. `hoa:<sessionId>`).
- Cross-tool collision: Claude Code's own sweep skips worktrees outside `.claude/worktrees/`, so HOA-created worktrees under `~/.hoa/worktrees` are not auto-swept by Claude Code.

### Gaps

- Behavior of `git worktree remove` on Windows when files are open by an agent/IDE (handle locks, `EBUSY`); not tested or sourced.
- Time/space numbers for large repos.

---

## 7. Concurrency and safety: index.lock, running git from the app vs from the agent, races in `worktree add`

### Takeaway

(Can: create different branches/paths in parallel. Can't: rely on git for same-path exclusion or atomic failure cleanup. Shouldn't: auto-delete `index.lock`. Complexity: serializing per repo and rolling back failed adds.) Each linked worktree has its own index (and HEAD), so `index.lock` contention is per worktree, not repo-wide; repo-wide shared locks are on refs, `packed-refs`, config and gc. `worktree add` is not safe against concurrent callers using the same path (leaves garbage), is safe-ish for different paths/branches, and fails loudly (but leaves state) on same-branch races. Serialize creation per repo in the app, and keep the app's git calls read-only (or short) while an agent is running in the worktree.

### Cited Findings

- Each linked worktree has its own admin dir with `HEAD`, `index`, `logs`, `refs`, `commondir`, `gitdir` (listing of `.git/worktrees/par2`). — [Local experiment]
- A stale `<main>/.git/index.lock` did not block `git status` in the main checkout (status falls back to no-lock refresh) nor git in a linked worktree (different index). — [Local experiment]
- 6 parallel `worktree add -b parN ../parN` (different branches and paths): all succeeded (9 worktrees listed in total). — [Local experiment]
- 4 parallel `worktree add -b same ../sameN` (same branch, different paths): one succeeded, others failed with `a branch named 'same' already exists` or `cannot lock ref 'refs/heads/same': reference already exists`. — [Local experiment]
- 4 parallel `worktree add -b spN ../samepath` (same path, different branches): outcomes were inconsistent. One error was `'../samepath' already exists`; another was `Unable to create '.git/worktrees/samepath2/index.lock': File exists`; afterwards `worktree list` showed TWO entries for the same path (`samepath` and `samepath2`), both flagged `prunable`, and extra branches (`sp2`, `sp3`) remained created by failed attempts. So a failed/racing add can leave stray branches and admin dirs. — [Local experiment]
- Claude Code: with the sandbox on, `git commit` in a subdirectory of a worktree can fail with an `index.lock` error ("fail with an `index.lock` error if you run `claude` in a subdirectory of the worktree"). It also blocks agents from redirecting git into the main checkout (`git -C`, `--git-dir`, `GIT_DIR`, `GIT_WORK_TREE`, `cd` to main) while isolated. — [Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)
- Claude Code's worktree isolation check refuses a directory whose `.git`/`core.worktree` resolves into the main checkout. — same source.
- git-worktree manual: `add --lock` "without a race condition", i.e. use it instead of `add` then `lock`. — [git-worktree](https://git-scm.com/docs/git-worktree)

### Inferences

- Serialize all mutating git admin operations (`add`, `remove`, `prune`, `move`, branch create/delete) per common-dir inside the app, e.g. a keyed mutex/semaphore, and pre-check path non-existence. Do not rely on git for same-path exclusion.
- On failure of `worktree add`, always run cleanup: `git worktree list --porcelain` to check if an entry for the intended path was created, `git branch -d` the branch only if the app created it in this attempt, `git worktree prune`, remove the target dir.
- Retry policy for `index.lock`/ref-lock errors: bounded retry with backoff; never delete `index.lock` automatically (it may belong to a live agent process).
- Keep app-run git invocations minimal while an agent runs: use read-only commands, `git --no-optional-locks status` (a flag, documented in the git manual; I didn't verify here) to avoid `index.lock` collisions with the agent's own git; parse with `-z`.
- Environment hygiene: scrub inherited `GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_INDEX_FILE` before spawning git for a path, since they override discovery (Claude Code blocks these in agent commands for this reason; the scrub is my inference).

### Gaps

- Behavior under heavy parallel `git gc --auto` from agents while the app prunes; not tested.
- No data on network filesystems or antivirus-induced lock failures on Windows.

---

## 8. Security: path traversal, staying under `~/.hoa/worktrees`, additional-directory access for the agent

### Takeaway

(Can: validate branch names with `check-ref-format` and contain paths with realpath checks. Can't: treat a valid branch name as a safe path segment. Shouldn't: act on persisted paths without revalidation. Complexity: symlinks, Windows names, agent write access to the main `.git`.) The app must treat branch names, session titles and user input as untrusted when building paths, canonicalize and verify containment under the worktrees root before any destructive operation, and refuse symlinked path components. Git's own ref-name validation blocks `..`-style branch names but does not make a branch name a safe path segment (slashes are allowed).

### Cited Findings

- `git check-ref-format --branch` rejects `feat/../evil`, `../evil`, `a/b.lock` and `-evil` (all exit 128) but accepts `feat/slash/deep`. — [Local experiment]
- Claude Code refuses to create a worktree when `.claude`, `.claude/worktrees` or the worktree directory is a symlink, citing a bug before v2.1.212 where "if the repository already contained a committed symlink at one of those paths, worktree creation followed it and could create files outside the repository". — [Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)
- Claude Code's worktree-enter flow asks for approval when a path is outside `.claude/worktrees/` because the move "takes the session's working directory, write access, and project configuration such as `CLAUDE.md` and settings to that location". — same source.
- Claude Code skips the repository's own git filter drivers when it creates a worktree, because "a filter driver is a shell command, and anything that can write to the repository, including Claude, could have put one there"; it also refuses repo config keys that point git-lfs at a program to run and conditional includes in `.git/config`. — same source.
- Claude Code treats a refused worktree with a `.git` entry that resolves into the protected main checkout as unsafe because `git reset --hard` there "would act on the main checkout instead of the worktree". — same source.
- Conductor states "Workspace isolation is development isolation, not a security boundary." — [Conductor workspaces and branches](https://www.conductor.build/docs/concepts/workspaces-and-branches)
- Windows: removing a worktree containing an NTFS junction or directory symlink deletes only the link, not its target (Claude Code's behavior; relevant to avoid following links when deleting). — [Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)
- Hooks and repo config are code execution: `worktree add` runs the repo's `post-checkout` hook with cwd in the new worktree. — [Local experiment]

### Inferences

- Path construction rules: build `<root>/<repoKey>/<slug>` from sanitized, app-generated components (hash/id), never raw branch names; after join, `realpath` the parent and assert `startsWith(realpath(root) + sep)`; reject if any existing component is a symlink; on delete, re-verify containment and that the dir's `.git` file points at the expected repo's admin dir (a "belongs to a different repository" check, as Claude Code does).
- Never run `rm -rf`/`git worktree remove --force` on a path read from a persisted record without re-validating it; persisted records can be edited or stale.
- Agent permissions: the agent's cwd is the worktree, which lives outside the Project cwd, yet git in a linked worktree writes to the main repo's shared `.git` (refs, objects, `worktrees/<id>`). Evidence from Claude Code: "With the sandbox enabled, commands such as `git commit` work in a session at the worktree's root", but by default fail with an `index.lock` error from a subdirectory of the worktree (see Section 7). So Claude Code evidently special-cases the common dir for sandbox writes. Whether the ACP agents HOA hosts (and their sandboxes) allow writing to the main `.git` is a gap. Granting write access to the main `.git` directory lets an agent alter the main repo's config and hooks, which is a trade-off; keep any additional-directory grant as narrow as possible and only when needed.
- Main checkout protection: consider blocking agent edits and git redirects into the main checkout while a session is isolated, as Claude Code does (path checks plus blocking `git -C`, `--git-dir`, `GIT_DIR`, `GIT_WORK_TREE`).
- Repo-controlled hooks and filters: decide whether to run them (functionality: husky, LFS) or neutralize them (security), as Claude Code does for filters.

### Gaps

- Specifics of Tauri file-system scope/capabilities for `~/.hoa/worktrees` were not researched here (another researcher's scope).
- Which sandboxes/permissions the ACP agents HOA hosts apply to the main repo's `.git` when cwd is a linked worktree: not researched.
- Windows reserved names and ADS path forms for sanitization not sourced.

---

## 9. Calling git: shelling out vs libraries (simple-git, isomorphic-git, git2/libgit2, gix), and git availability

### Takeaway

Shell out to the `git` CLI (with `-z`/porcelain output, scrubbed env, timeouts) for all worktree operations. No library covers the full worktree lifecycle with git's own semantics: isomorphic-git lacks linked-worktree support, libgit2 has add/lock/prune but not git's `remove` safety checks, and gix can create but not yet move/remove/repair linked worktrees. Git is not guaranteed present on user machines, so detect it and give a clear install path.

### Cited Findings

- gix: its `crate-status.md` lists `[x] create linked worktrees`, `[x] open a repository with worktrees`, read locked state, obtain "prunable" information, but `[ ] move, remove, and repair linked worktrees`; and a documented deviation: "The delicate interplay between `GIT_COMMON_DIR` and `GIT_WORK_TREE` isn't implemented." — [gitoxide crate-status.md](https://github.com/GitoxideLabs/gitoxide/blob/main/crate-status.md) (checked via raw file: `[x] create linked worktrees` at line 192, `[ ] move, remove, and repair linked worktrees` at line 193).
- libgit2: public API includes `git_worktree_add` with `git_worktree_add_options` (fields include `lock` and `ref`), `git_worktree_lock/unlock/is_locked`, `git_worktree_validate`, `git_worktree_prune`. — [libgit2 worktree.h](https://sources.debian.org/src/libgit2/1.9.2%2Bds-3/include/git2/worktree.h) (header listing in my raw fetch: lines for `git_worktree_add_options`, `lock`, `ref`, `git_worktree_lock`, `git_worktree_prune`).
- libgit2 history: an older issue says `git_worktree_add()` always created a new branch named after the worktree from the parent's current branch and errored if a branch with that name existed; a later change added an option to use an existing reference. The gert (R) package pre-checks "already checked out"/"must not exist" itself "to avoid libgit2 putting us in a corrupt worktree state" (secondary source via search summary, not fetched in full). — [libgit2sharp issue 1471](https://github.com/libgit2/libgit2sharp/issues/1471), [gert tests](https://win-builder.r-project.org/incoming_pretest/gert_2.3.0_20260107_103426/Windows/examples_and_tests/tests/testthat/test-worktree.R)
- git2-rs `WorktreeAddOptions`: methods `lock`, `reference`, `checkout_existing`, `raw`. I could not confirm which `Worktree` methods (prune/validate/is_locked) git2-rs exposes. — [git2 WorktreeAddOptions](https://docs.rs/git2/latest/git2/struct.WorktreeAddOptions.html)
- isomorphic-git: a linked-worktree repo (where `.git` is a file) failed with "ResolveRefError: could not resolve reference" in an issue titled "Unresolvable reference when .git is a file (git worktree support)"; mirror shows it open (stale snapshot). — [issue mirror](https://lightrun.com/answers/isomorphic-git-isomorphic-git-unresolvable-reference-when-git-is-a-file-git-worktree-support)
- simple-git: no dedicated worktree API found in its README; it is a wrapper that spawns the `git` binary (so `raw([...])` would work, per my knowledge, unverified here). — [simple-git on npm](https://npmjs.com/package/simple-git)
- git availability: git-scm's macOS page says "Apple ships a binary package of Git with Xcode Command Line Tools" installed via `xcode-select --install`, or Homebrew (`brew install git`); third-party builds "may not be up to date". It does not say that running `git` triggers an install prompt. — [git-scm macOS install](https://git-scm.com/install/mac)
- Claude Code's worktree feature itself requires a git repo and at least one commit; it shells out to git and exposes `WorktreeCreate`/`WorktreeRemove` hooks as the extension seam. — [Claude Code worktrees docs](https://code.claude.com/docs/en/worktrees.md)
- Local git on this machine is 2.56.0; the manual page version in git-scm is 2.56.0. — [Local experiment], [git-worktree](https://git-scm.com/docs/git-worktree/2.54.0)

### Inferences

- Recommendation: shell out. Reasons from the facts above: (1) every operation needed (add with safety checks, remove with dirty/locked refusal, prune, repair, list -z) is a first-class git CLI feature with documented stable porcelain; (2) libraries lag (gix lacks remove/repair; libgit2 lacks git's remove safety semantics and has had corrupt-state risk reported; isomorphic-git lacks linked worktree support); (3) hooks, filters, LFS, config includes behave like the user's git only when the real git runs.
- From Node/Effect: `child_process.spawn('git', args)` with array args (never a shell string), `cwd`, env scrub, `-z`, timeouts, and capturing stderr as the failure message; `simple-git` adds nothing for worktrees except convenience. From Rust/Tauri: `std::process::Command`/`tokio::process::Command` or the shell plugin; `git2` is acceptable only for read-only things already done in-process. Don't mix: a library and the CLI may disagree on edge cases.
- Git presence: macOS may have no git until the user installs Xcode CLT/Homebrew (the stub behavior of `/usr/bin/git` is from my memory and not confirmed by the sources fetched); Windows needs Git for Windows installed. The app needs a startup check (`git --version`), a min-version check (2.36 floor recommended above), and graceful degradation: sessions still attribute via persisted mapping; creation UI disabled with a clear message.
- Bundling git as a sidecar is possible but adds licensing (GPLv2) and platform work; not researched.

### Gaps

- Whether `/usr/bin/git` on stock macOS prompts to install CLT (from memory; not verified here) and how Tauri apps detect a usable git.
- git2-rs `Worktree` struct API (prune, validate) not fetched.
- Current maintenance/health of simple-git beyond its npm page.
- Git for Windows version floor and how Windows installs commonly ship git; not sourced.
