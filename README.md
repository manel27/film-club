# Film Club

A small, private web platform for a weekly film club: films watched, who chose
them, who was there, scores and comments. It replaces a shared spreadsheet.

- Front end: Vite + React + TypeScript, served by GitHub Pages at
  <https://manel27.github.io/film-club/>.
- Back end: Supabase (Postgres with Row Level Security, Auth, Edge Functions).
- Access is invite-only. All club data lives in Supabase behind login and RLS;
  this repository contains code only, no data and no secrets.

## Running locally

Requirements: Node.js 26 (see `.nvmrc`; `nvm use` picks it up) and npm. The minimum
supported version is 22.22 (`engines` in `package.json`). If `nvm` can't be
loaded in your shell, put its Node on `PATH` directly instead:
`export PATH="$HOME/.nvm/versions/node/v26.13.1/bin:$PATH"` (use the version you installed).

```bash
npm ci
cp .env.example .env.local   # then fill in the Supabase URL and publishable key
npm run dev                  # http://localhost:5173/film-club/
```

Useful scripts:

| Command                 | What it does                                               |
| ----------------------- | ---------------------------------------------------------- |
| `npm run dev`           | Start the dev server                                       |
| `npm run lint`          | ESLint                                                     |
| `npm run typecheck`     | TypeScript type check                                      |
| `npm test`              | Unit tests (Vitest)                                        |
| `npm run build`         | Production build into `dist/`                              |
| `npm run e2e`           | End-to-end tests (Playwright)                              |
| `npm run db:start`      | Start the local Supabase stack                             |
| `npm run db:test`       | Database tests (pgTAP)                                     |
| `npm run db:reset`      | Rebuild the local database                                 |
| `npm run db:types`      | Regenerate `database.types.ts`                             |
| `npm run functions:env` | Write `supabase/functions/.env` for e2e (never overwrites) |

For end-to-end tests, install the browser once with
`npx playwright install --with-deps chromium` (the `--with-deps` part needs sudo
on Linux/WSL). They run against the **local** Supabase stack: first run
`npm run functions:env` (writes the git-ignored `supabase/functions/.env` that
points the Edge Functions at the e2e fake TMDB, with a placeholder token; CI runs
the same script; it never overwrites an existing file, so delete yours first if
it should point at the fake TMDB), then start the stack (`npm run db:start`). Playwright reads the stack's URL and throwaway dev keys
from `supabase status`, builds the app into `dist-e2e/` pointed at it, creates
synthetic test logins (`*@example.test`) and removes them afterwards. It refuses
to run against anything that isn't on your machine.

Supabase configuration, migrations and database tests live in `supabase/`
(`npx supabase ...`; the CLI is a dev dependency). See `supabase/README.md`.

## Logging in

Login is email + password. There is no sign-up: accounts come from invites (a
later phase) or, for the first admin, from the bootstrap script below. Every
page except `#/login` needs a session; a login that isn't linked to a club
profile sees "Your account isn't linked yet".

## Admin bootstrap

`scripts/create-admin.mjs` creates Manel's login and makes it the admin. It
creates (or finds) the auth user with the email already confirmed, then links
it to the existing **Manel** placeholder profile (from the history import) and
sets the role to admin. If there is no Manel profile yet (the import hasn't
run), pass `--create-profile` and it creates one; without that flag it stops.

1. Put the project URL and **secret** key in an env file that git ignores, for
   example `admin.env.local` (any `*.local` file is ignored) or a file outside
   the repository:

   ```ini
   SUPABASE_URL=http://127.0.0.1:54321      # local: "API URL" from `npx supabase status`
   SUPABASE_SECRET_KEY=...                   # local: "Secret key" from `npx supabase status`
   ```

   The script never prints the key. It resolves symlinks and refuses an env
   file inside any git working tree (including a worktree) unless git confirms
   that the file is ignored there; if git can't check, it refuses. Plain
   `http://` is only accepted for a local stack.

2. Run it and type the password at the hidden prompt (twice):

   ```bash
   node scripts/create-admin.mjs --env admin.env.local --email you@example.com
   ```

   Options: `--name` (profile to link, default `Manel`; matched exactly,
   ignoring case and surrounding spaces, no wildcards), `--create-profile`
   (create the profile if there is none with that name), `--colour '#rrggbb'`
   (only with `--create-profile`), `--reset-password` (set a new password on an
   existing login). There is no password option on purpose: it would end up in
   your shell history. It must run in an interactive terminal (piped input is
   refused).

Running it again changes nothing. It refuses, without changing anything, if the
profile is already claimed by a different login, if the email is already
linked to another profile, or if the name is a system profile (Cinema, Sheet
archive), or if more than one profile has that name. If linking fails after it
created a new login, it deletes that login again (and tells you to delete it by
hand in the dashboard if even that fails).

- **Local first.** On the local stack, run `npm run db:reset` afterwards before
  `npm run db:test`: the pgTAP tests expect the seed exactly as it is.
- **Production is an owner gate** (plan phase 4d): only after Manel approves.
  For a non-local URL the script asks you to type the host name to confirm.
  Use the hosted project's secret key from the Supabase dashboard (API keys),
  keep the env file outside the repository and delete it afterwards.

## Running the club (admin guide)

Everything below is on the **Admin** page (only admins see it) unless it says
otherwise.

- **Invite someone.** Add them with **Add person** (name, colour, role), or
  find them in the list if they are already there from the history. Press
  **Create invite**, then **Copy link** and send it to them privately: it is
  shown only once. They open it, choose an email and password, and are in. A
  person needs a colour before they can be invited.
- **Reset a password.** For someone who already has a login, press **Create
  reset link** and send it the same way. They choose a new password; the old
  one and their open sessions stop working. **Revoke** kills a link you sent
  by mistake; **Regenerate** replaces it.
- **Remove a login.** **Remove login** deletes their email and password, so
  they can't log in any more. Everything else stays: their name, colour,
  films, attendance, scores, comments and suggestions. You can invite them again later.
- **Change roles and colours.** **Edit** next to a person. You can't change
  your own role, and the club always keeps at least one admin.
- **Answer suggestions.** Not on the Admin page: **Support**, in the menu, is
  the club's suggestion box. Everyone logged in (viewers too) can write one and
  sees only their own; moderators and admins see them all and can reply. Its
  author can delete a suggestion until someone else replies; an admin can
  delete any (its replies go with it). When one is dealt with, a moderator or
  admin presses **Close suggestion**: nobody can reply to it until staff press
  **Reopen suggestion**. The list shows open ones first and can show only open
  or only closed ones. There are no email notifications, so look in now and
  then.
- **Export the data every month.** **Export all data** downloads one zip (a
  complete JSON file plus a CSV per table, no emails or passwords). Keep it
  somewhere private and safe, such as your own cloud drive, and keep the old
  ones. It is a record to rebuild from, not a backup button: there is no
  one-click restore from it. If there has been no export for 30 days, admins
  see a reminder at the top of every page until they export again.

### Keeping the database awake

The free Supabase plan pauses a project after a period of inactivity (roughly
a week). The **Keep-alive** workflow (`.github/workflows/keepalive.yml`) makes
one harmless read every 3 days so that doesn't happen.

- **See it:** the repository's **Actions** tab → **Keep-alive**.
- **Run it by hand:** Actions → Keep-alive → **Run workflow**.
- **A failure email from GitHub** means the ping didn't get through (Supabase
  down, project paused, or the URL or key changed). Run it by hand once; if it
  fails again, check the project in the Supabase dashboard.
- **If Supabase pauses the project anyway:** open the Supabase dashboard,
  choose the project and press **Restore**. It takes a few minutes and the
  data is intact. This one-click restore only works for a limited time (the
  dashboard shows how many days are left); after that you can only download a
  backup file and restore it into a new project. Another reason for the
  monthly export.
- **Important:** in a public repository, GitHub automatically switches off
  scheduled workflows when there has been no repository activity for 60 days.
  The keep-alive's own runs probably don't count as activity. Pushing a commit
  before day 60 resets that clock, but once the workflow is switched off a
  commit does **not** switch it back on: go to Actions → Keep-alive and press
  **Enable workflow**. If the repository is quiet, set yourself a reminder
  every 6 weeks or so to check the Actions tab (or push a small change).

### Deploying

Merging to `main` deploys the site to GitHub Pages automatically. Database
changes (`supabase/migrations/`) and Edge Functions are **not** deployed
automatically: they are pushed by hand, and only with the owner's OK.

## Weekly backup

Every Sunday at 00:00 Lisbon time a timer on the owner's PC (WSL) runs
`scripts/backup.sh`, which saves the hosted database into
`~/film-club-backups/<YYYY-MM-DD>/`:

- `schema.sql.gz`: tables, functions, policies of the project's own schemas
  (`public`, `app`). Supabase's own schemas (`auth`, `storage`, ...) are left
  out by the CLI because a Supabase project creates them itself.
- `data.sql.gz`: the rows of every schema except Supabase's internal ones, so
  `public` **and** `auth` (`auth.users`, `auth.identities`): after a restore
  everyone can still log in with their password. The CLI's default data dump
  already includes `auth` (only `auth.schema_migrations` is left out); the
  script refuses a data dump without `auth.users` and `auth.identities` rows.

**These files hold every member's email address and password hash.** They stay
private (folder `700`, files `600`); never commit, upload or share them.

The backup just made plus the 7 newest other dated folders are kept; older ones
are deleted, but only after the new backup is complete. Other files in
`~/film-club-backups` are never touched. Each file is written to a temporary
folder first and checked (not empty, valid gzip, ends with pg_dump's
`-- PostgreSQL database dump complete`) before it replaces anything; a second
run on the same day replaces that day's folder only once the new one passed.
The script waits up to 10 minutes for Docker (the CLI runs `pg_dump` in a
container) and the network, then tries the dump 3 times, a minute apart; if
that fails, systemd tries the whole run again after 30 minutes, up to 3 times
a day. Each failure shows a Windows notification **"Film club backup failed"**
with the reason. Successes are silent. Everything goes to
`~/film-club-backups/backup.log`. It uses the project the repo is linked to
(`npx supabase link`) and the CLI's own login; the script never reads either.

**When it runs:** the timer only fires while WSL is running. "Linger" (turned
on by the installer) keeps your user's services going without a terminal open,
but it does not start or keep WSL running: Windows shuts WSL down a while
after the last WSL window closes, and after a restart WSL is off until you open
it. If WSL isn't running at 00:00 on Sunday, the backup runs as soon as WSL
next starts.

So Windows starts it too: a **Task Scheduler** task "Film club backup" runs
every Sunday at 00:00, while you're logged in to Windows. It starts WSL just
for the backup (about 30 seconds), then WSL shuts down again on its own, so
nothing keeps running between backups. If the PC was off or you weren't logged
in, it runs as soon as you next log in. Both may fire on the same Sunday; that's
harmless (one run at a time, and a second run that day only replaces that day's
backup once the new one is verified). Nothing runs while the PC is off or
nobody is logged in to Windows.

- **Create or update the task** (PowerShell on Windows, as yourself, no admin):

  ```powershell
  $a = New-ScheduledTaskAction -Execute 'C:\Windows\System32\conhost.exe' -Argument '--headless C:\Windows\System32\wsl.exe -d Ubuntu -u user-pc -- systemctl --user start film-club-backup.service'
  $t = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At '00:00'
  $s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
  $p = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName 'Film club backup' -Action $a -Trigger $t -Settings $s -Principal $p -Force
  ```

  `conhost --headless` keeps a console window from flashing up. Replace
  `Ubuntu` and `user-pc` if your distro or WSL user differ (`wsl -l -v`).

- **Run it now from Windows:** `Start-ScheduledTask -TaskName 'Film club backup'`;
  last result: `Get-ScheduledTask -TaskName 'Film club backup' | Get-ScheduledTaskInfo`
  (`LastTaskResult` 0 means WSL ran the service; the backup's own result is in
  the log).
- **Remove it:** `Unregister-ScheduledTask -TaskName 'Film club backup'`.

**If backups silently stop** (timer or task removed, WSL never up on a Sunday,
the service dying before it can report), `scripts/backup-check.sh` notices:
it finds the newest `~/film-club-backups/<YYYY-MM-DD>/` folder holding both
`schema.sql.gz` and `data.sql.gz` (other folders and files are ignored, and so
are dates after today). If there is none, or it is more than 8 days old, it
shows a Windows notification **"Film club backup is N days old"** (or **"Film
club backup: no backup found"**), adds a `CHECK:` line to `backup.log` and
exits 1. A backup exactly 8 days old is fine (a weekly backup plus a day).
Otherwise it is silent and logs nothing. It never creates the folder, never
starts a backup and needs no Docker or network; in the folder it writes only
`backup.log` and the `.lock` it shares with the backup (creating them if
missing). It still checks while a backup is running (or hung), and a backup
that starts during a check waits up to 30 seconds for it
(`FILM_CLUB_BACKUP_LOCK_WAIT`). Settings, at the top of the script:
`FILM_CLUB_BACKUP_MAX_AGE_DAYS` (default 8), `FILM_CLUB_BACKUP_DIR`,
`FILM_CLUB_BACKUP_DATE` (today).

A second Task Scheduler task, "Film club backup check", runs it 10 minutes
after you log in to Windows (so it doesn't compete with a catch-up backup for
WSL) and every day at 12:00. It runs the script directly through WSL, not
through systemd, so it still works when the timer or the service units are
gone. **Limit:** if WSL itself can't start, the check can't run either, so
then nothing warns you.

- **Create or update the check task** (PowerShell on Windows, as yourself, no admin):

  ```powershell
  $a = New-ScheduledTaskAction -Execute 'C:\Windows\System32\conhost.exe' -Argument '--headless C:\Windows\System32\wsl.exe -d Ubuntu -u user-pc -- /home/user-pc/film-club/scripts/backup-check.sh'
  $t1 = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  $t1.Delay = 'PT10M'
  $t2 = New-ScheduledTaskTrigger -Daily -At '12:00'
  $s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
  $p = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName 'Film club backup check' -Action $a -Trigger $t1, $t2 -Settings $s -Principal $p -Force
  ```

  Replace `Ubuntu` and `user-pc` (twice) as for the backup task.

- **Run it now from Windows:** `Start-ScheduledTask -TaskName 'Film club backup check'`.
  Its result is the notification and the log: Task Scheduler's "Last Run
  Result" is that of `conhost`, which may be 0 even when the check warned.
- **Remove it:** `Unregister-ScheduledTask -TaskName 'Film club backup check'`.
- **Test it by hand** (in WSL), pretending today is 9 days after the newest
  backup, e.g. for a backup of 2026-12-06:
  `FILM_CLUB_BACKUP_DATE=2026-12-15 bash ~/film-club/scripts/backup-check.sh; echo $?`
  shows the notification and prints `1`; with `2026-12-14` it prints
  `backup OK: ...` and `0`. The warning also lands in `backup.log`.

- **Install** (once; safe to repeat): `bash ~/film-club/scripts/install-backup.sh`.
  It copies `scripts/systemd/film-club-backup.{service,timer}` into
  `~/.config/systemd/user/`, enables the timer and turns on linger.
- **Uninstall:** `bash ~/film-club/scripts/install-backup.sh --uninstall`
  (backups are kept).
- **See the timer:** `systemctl --user list-timers film-club-backup.timer`;
  last run: `systemctl --user status film-club-backup.service`.
- **See the log:** `tail -n 20 ~/film-club-backups/backup.log`.
- **Run it now:** `systemctl --user start film-club-backup.service` (or
  `bash ~/film-club/scripts/backup.sh` in a terminal).
- **Settings** (environment variables, documented at the top of the script):
  folder, how many to keep, and `FILM_CLUB_BACKUP_TARGET=local` to back up the
  local stack instead. A local backup goes to `~/film-club-backups-local`, and
  the script refuses to put one into `~/film-club-backups`, so a test never
  mixes with (or rotates away) the real backups.

### Restore drill (local stack; do it every few months)

This proves a backup can be restored, without touching the hosted project.
`psql` runs inside the local database container, so nothing needs installing.
The data must go into **empty** tables: `db reset --no-seed` gives exactly
that. `-1` runs the whole file as one transaction, so a restore either loads
everything or nothing.

```bash
cd ~/film-club
npx supabase start -x mailpit
npx supabase db reset --local --no-seed   # migrations only, empty tables
B=~/film-club-backups/2026-12-06          # the backup to test
gzip -dc "$B/data.sql.gz" |
  docker exec -i supabase_db_film-club psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 -q -o /dev/null
# Row counts:
docker exec -i supabase_db_film-club psql -U postgres -d postgres -At <<'SQL'
SELECT format('SELECT %L, count(*) FROM %I.%I', schemaname || '.' || tablename, schemaname, tablename)
FROM pg_tables WHERE schemaname = 'public' OR (schemaname = 'auth' AND tablename IN ('users', 'identities'))
ORDER BY 1 \gexec
SQL
npx supabase db reset --local             # back to the synthetic seed: no member data stays
npx supabase stop
```

No output from the restore line means it worked. Compare the counts with the
Table Editor in the Supabase dashboard: they match, give or take whatever
changed since the backup's date (new scores, comments...). If the migrations
in the repo are newer than the backup, the data may not fit; check out the
commit from the backup's date first.

### Disaster restore (into a new Supabase project)

1. Create a new project in the Supabase dashboard and note its database
   password. **Connect** → **Session pooler** gives its connection string; it
   shows `[YOUR-PASSWORD]` where your password goes: replace it, brackets
   included.
2. Start the local stack (`npx supabase start -x mailpit`): only for its `psql`.
3. Load the schema, then the data, each as one transaction. The connection
   string holds the password, so it is typed in (not saved in a file or the
   shell history) and handed to the container as an environment variable, not
   on a command line:

   ```bash
   read -rs DB_URL && export DB_URL   # paste the connection string, then Enter
   B=~/film-club-backups/2026-12-06
   for f in schema data; do
     gzip -dc "$B/$f.sql.gz" | docker exec -i -e DB_URL supabase_db_film-club \
       sh -c 'psql "$DB_URL" -v ON_ERROR_STOP=1 -1 -q -o /dev/null' || break
   done
   unset DB_URL
   ```

   The new project must be empty (nothing created in it yet). The data file
   starts with `SET session_replication_role = replica`, so triggers don't
   fire twice while rows go in. A schema dump made from the **local** stack
   also creates the `tests` schema and the `pgtap` extension (the local test
   helpers); backups of the hosted project don't have them.

4. Point the repo at the new project and record that its migrations are
   already in place (the schema came from the backup, so `db push` must not
   run them again). Do this with the repo checked out at the backup's date, so
   only migrations the backup contains are marked:

   ```bash
   npx supabase link --project-ref <new-project-ref>
   npx supabase migration repair --remote --status applied \
     $(ls supabase/migrations | sed -n 's/^\([0-9]*\)_.*\.sql$/\1/p')
   npx supabase migration list --remote   # every version shows on both sides
   ```

5. Not in the backup, so set again by hand: Edge Functions and their secrets
   (TMDB token), Auth settings (site URL, redirect URLs, email), and the
   GitHub variables and secrets that hold the project URL and keys (deploy and
   keep-alive).

## Secret scanning

Commits are scanned by [gitleaks](https://github.com/gitleaks/gitleaks) both
locally and in CI. Enable the local pre-commit hook once per clone:

```bash
git config core.hooksPath .githooks
```

Only the Supabase project URL and the **publishable** key are used by the
front end; both are public by design. Never commit `.env.local` or any secret
key.

## Deployment

Every push to `main` builds the site and deploys it to GitHub Pages through
GitHub Actions (`.github/workflows/deploy.yml`).
