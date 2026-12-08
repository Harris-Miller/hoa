# Recover HOA state

## Upgrade from the old state files

Before opening the updated desktop app or VS Code extension for the first time, close every older HOA desktop and VS Code window and [check that the Hub has exited](#check-that-the-hub-has-exited). Update both apps, then open the new version. The Hub imports the old JSON state once and leaves the files in place. If import fails, fix the named file and retry. Changes made by an older version after this import stay in JSON and do not return to the database. If you roll back, that older version reads the old JSON, not changes made in SQLite.

## Check that the Hub has exited

The Hub is a background `node` process running `hub.mjs`. It exits by itself about 30 seconds after the last HOA window closes. Its default port is 47821 (the `hubPort` setting in `~/.hoa/settings.json`; development builds use `devHubPort`, 47822 by default). While it runs, its process id is in `~/.hoa/hub.json`; the Hub removes that file when it exits.

On macOS, in Terminal. No output from either command means the Hub has exited:

```sh
lsof -nP -iTCP:47821 -sTCP:LISTEN
pgrep -fl hub.mjs
```

If something remains, quit the HOA windows again and rerun both commands until they print nothing. As a last resort, stop it with `kill <pid>` using the process id shown, or in `~/.hoa/hub.json`.

On Windows, in PowerShell. No output from either command means the Hub has exited:

```powershell
Get-NetTCPConnection -LocalPort 47821 -State Listen -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object CommandLine -like '*hub.mjs*'
```

If something remains, quit the HOA windows again and rerun both commands until they print nothing. As a last resort, stop it with `Stop-Process -Id <ProcessId>`.

## Restore a database backup

If HOA reports a schema newer than the installed app supports, update HOA instead of replacing the database.

The Hub keeps a consistent backup at `~/.hoa/sql-backups/hoa.backup.sqlite`. It can lag behind recent changes. Restore it if the database is damaged or missing and HOA reports a backup. A pre-migration copy in the same directory may also be available after a failed migration. Preserve the files before choosing an older copy.

1. Quit all HOA desktop windows and all VS Code windows using HOA. [Check that the Hub has exited](#check-that-the-hub-has-exited) before touching its files. Do not restore while any HOA client or Hub is running.
2. Move `hoa.sqlite` and its `hoa.sqlite-wal` and `hoa.sqlite-shm` files, if present, together to a safe folder outside `~/.hoa`. Keep all three for possible recovery. Do not reuse old sidecars with the restored backup.
3. Copy `sql-backups/hoa.backup.sqlite` to `hoa.sqlite` in the HOA home. If that file is absent and a pre-migration copy is available, copy the appropriate `pre-migration-v<N>.sqlite` instead. Leave the original backup in place.
4. Start HOA and verify your Projects and sessions. Changes newer than the backup may be missing.

The same steps in a shell. On macOS, in Terminal:

```sh
set -e
SAFE=~/hoa-damaged-$(date +%Y%m%d%H%M%S)
mkdir "$SAFE"
for f in hoa.sqlite hoa.sqlite-wal hoa.sqlite-shm; do
  [ -e ~/.hoa/$f ] && mv ~/.hoa/$f "$SAFE"/
done
cp ~/.hoa/sql-backups/hoa.backup.sqlite ~/.hoa/hoa.sqlite
```

On Windows, in PowerShell:

```powershell
$safe = Join-Path $env:USERPROFILE ("hoa-damaged-" + (Get-Date -Format yyyyMMddHHmmss))
New-Item -ItemType Directory $safe | Out-Null
foreach ($f in 'hoa.sqlite', 'hoa.sqlite-wal', 'hoa.sqlite-shm') {
  $p = Join-Path $env:USERPROFILE ".hoa\$f"
  if (Test-Path $p) { Move-Item $p $safe }
}
Copy-Item "$env:USERPROFILE\.hoa\sql-backups\hoa.backup.sqlite" "$env:USERPROFILE\.hoa\hoa.sqlite"
```

To use a pre-migration copy instead, replace the source file with `pre-migration-v<N>.sqlite` in the same `sql-backups` folder.

On macOS, the HOA home is `~/.hoa`. In Finder, use **Go › Go to Folder** and enter `~/.hoa` to move and copy the files. On Windows, the HOA home is `.hoa` under your user profile, usually `C:\Users\<your-name>\.hoa`. In File Explorer, enter `%USERPROFILE%\.hoa` in the address bar. If Windows reports that a file is in use, close the remaining HOA clients and check again that the Hub has exited before retrying.

Keep the original database and backup if recovery fails.
