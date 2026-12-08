# Recover HOA state

## Upgrade from the old state files

Before opening the updated desktop app or VS Code extension for the first time, close every older HOA desktop and VS Code window. Update both apps, then open the new version. The Hub imports the old JSON state once and leaves the files in place. If import fails, fix the named file and retry. Changes made by an older version after this import stay in JSON and do not return to the database. If you roll back, that older version reads the old JSON, not changes made in SQLite.

## Restore a database backup

If HOA reports a schema newer than the installed app supports, update HOA instead of replacing the database.

The Hub keeps a consistent backup at `~/.hoa/sql-backups/hoa.backup.sqlite`. It can lag behind recent changes. Restore it if the database is damaged or missing and HOA reports a backup. A pre-migration copy in the same directory may also be available after a failed migration. Preserve the files before choosing an older copy.

1. Quit all HOA desktop windows and all VS Code windows using HOA. Wait for the Hub to exit before touching its files. Do not restore while any HOA client or Hub is running.
2. Move `hoa.sqlite` and its `hoa.sqlite-wal` and `hoa.sqlite-shm` files, if present, together to a safe folder outside `~/.hoa`. Keep all three for possible recovery. Do not reuse old sidecars with the restored backup.
3. Copy `sql-backups/hoa.backup.sqlite` to `hoa.sqlite` in the HOA home. If that file is absent and a pre-migration copy is available, copy the appropriate `pre-migration-v<N>.sqlite` instead. Leave the original backup in place.
4. Start HOA and verify your Projects and sessions. Changes newer than the backup may be missing.

On macOS, the HOA home is `~/.hoa`. In Finder, use **Go › Go to Folder** and enter `~/.hoa` to move and copy the files. On Windows, the HOA home is `.hoa` under your user profile, usually `C:\Users\<your-name>\.hoa`. In File Explorer, enter `%USERPROFILE%\.hoa` in the address bar. If Windows reports that a file is in use, close the remaining HOA clients and wait for the Hub to exit before retrying.

Keep the original database and backup if recovery fails.
