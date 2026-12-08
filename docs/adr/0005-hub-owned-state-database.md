# The Hub owns the state database

Projects, Tracked sessions, Pins, Workstreams and session links share one SQLite database owned exclusively by the Hub. Clients use the Hub store instead of opening SQLite. The Hub takes an exclusive database lock, runs bundled Effect SQL migrations before serving state, and refuses a schema newer than it understands. This replaces whole-file JSON writes, which could lose concurrent changes. Node 22.16 or newer is required, except Node 23 requires 23.10 or newer.

Production and packaged development use `~/.hoa/hoa.sqlite`. Live development uses a persistent database per Git branch, initially copied through the production Hub's online backup. See [CONTRIBUTING](../../CONTRIBUTING.md#live-development-databases).

The Hub makes consistent online recovery backups in `~/.hoa/sql-backups/hoa.backup.sqlite` and keeps a pre-migration copy until migration succeeds. A failed backup leaves the last good copy intact. Recovery is an offline manual operation, not an interactive restore; see [Recover HOA state](../../apps/website/content/guide/recover-state.md).

On first start, the Hub imports legacy JSON in one transaction and leaves the files intact. An existing database or backup directory prevents reimport after SQLite has been used. Older HOA versions continue to use JSON; their later changes are not imported into SQLite. This importer is temporary. Clients require an exact Hub protocol match, and a newer database schema is refused rather than downgraded.
