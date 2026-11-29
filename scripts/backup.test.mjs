// @vitest-environment node
// scripts/backup.sh with fake npx/docker/getent/powershell.exe on PATH: no Docker,
// no network, no database. The date is injected (FILM_CLUB_BACKUP_DATE).
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = fileURLToPath(new URL('./backup.sh', import.meta.url))
const REPO = path.dirname(path.dirname(SCRIPT))
const DAY = '2030-01-06' // fixed, not today

// FAKE_NPX: ok | fail-data | empty-data | nomarker-data | noauth | noidentities | fail-once | hang
const FAKE_NPX = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/npx.calls"
out=; data=; prev=
for a in "$@"; do
  [ "$prev" = -f ] && out=$a
  [ "$a" = --data-only ] && data=1
  prev=$a
done
end='-- PostgreSQL database dump complete'
[ "$FAKE_NPX" = hang ] && sleep 1
if [ -n "$data" ]; then
  case $FAKE_NPX in
    fail-data)
      echo 'INSERT INTO "public"."films"' > "$out"
      echo 'A new version of Supabase CLI is available' >&2
      echo 'failed to connect to postgresql://postgres.abc:hunter2@db.example:5432/postgres' >&2
      echo 'host=db.example PASSWORD=hunter3 token sbp_0123abcdef' >&2
      exit 1 ;;
    fail-once)
      if [ ! -e "$FAKE_DIR/failed" ]; then touch "$FAKE_DIR/failed"; echo 'network blip' >&2; exit 1; fi ;;
    empty-data) : > "$out"; exit 0 ;;
    nomarker-data) printf 'INSERT INTO "auth"."users" VALUES (1);\\n' > "$out"; exit 0 ;;
    noauth) printf 'INSERT INTO "public"."films" VALUES (1);\\n--\\n%s\\n--\\n\\nRESET ALL;\\n' "$end" > "$out"; exit 0 ;;
    noidentities) printf 'INSERT INTO "auth"."users" VALUES (1);\\n--\\n%s\\n--\\n' "$end" > "$out"; exit 0 ;;
  esac
  printf 'SET x;\\nINSERT INTO "auth"."users" VALUES (1);\\nINSERT INTO "auth"."identities" VALUES (1);\\n--\\n%s\\n--\\n\\n-- \\\\unrestrict k\\n\\nRESET ALL;\\n' "$end" > "$out"
else
  printf 'CREATE TABLE "public"."films" ();\\n--\\n%s\\n--\\n' "$end" > "$out"
fi
`
const FAKE_PS = `#!/bin/sh
printf '%s\\n' "$@" > "$FAKE_DIR/ps.args"
`

/** @type {string} */
let root
/** @type {string} */
let fake
/** @type {string} */
let dir

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'backup-test-'))
  fake = path.join(root, 'bin')
  dir = path.join(root, 'backups')
  mkdirSync(fake)
  const bins = {
    npx: FAKE_NPX,
    docker: '#!/bin/sh\n[ -z "$FAKE_DOCKER_DOWN" ]\n',
    getent: '#!/bin/sh\nexit 0\n',
    'powershell.exe': FAKE_PS,
  }
  for (const [name, body] of Object.entries(bins)) {
    writeFileSync(path.join(fake, name), body)
    chmodSync(path.join(fake, name), 0o755)
  }
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

/** @param {Record<string, string | undefined>} [env] */
function envFor(env = {}) {
  const all = {
    PATH: `${fake}:/usr/bin:/bin`,
    HOME: root,
    FAKE_DIR: root,
    FAKE_NPX: 'ok',
    FILM_CLUB_BACKUP_TARGET: 'local',
    FILM_CLUB_BACKUP_DIR: dir,
    FILM_CLUB_BACKUP_DATE: DAY,
    FILM_CLUB_BACKUP_WAIT: '0',
    FILM_CLUB_BACKUP_TRIES: '1',
    FILM_CLUB_BACKUP_RETRY_DELAY: '0',
    FILM_CLUB_BACKUP_POWERSHELL: path.join(fake, 'powershell.exe'),
    ...env,
  }
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined))
}
/** @param {Record<string, string | undefined>} [env] */
const run = (env) => spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: envFor(env) })

const log = () => readFileSync(path.join(dir, 'backup.log'), 'utf8')
const entries = () =>
  readdirSync(dir)
    .filter((e) => e !== '.lock')
    .sort()
/** The text the fake powershell.exe was asked to show, or null if never called. */
function notice() {
  const f = path.join(root, 'ps.args')
  if (!existsSync(f)) return null
  const args = readFileSync(f, 'utf8').trim().split('\n')
  return Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le')
}
/** @param {...string} names */
function oldFolders(...names) {
  for (const name of names) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    mkdirSync(path.join(dir, name), { recursive: true })
    writeFileSync(path.join(dir, name, 'data.sql.gz'), 'old')
  }
}

describe('backup.sh', () => {
  it('saves verified, private, gzipped schema and data dumps and stays quiet', () => {
    const r = run()
    expect(r.status, r.stderr).toBe(0)
    const day = path.join(dir, DAY)
    expect(entries()).toEqual([DAY, 'backup.log'])
    expect(readdirSync(day).sort()).toEqual(['data.sql.gz', 'schema.sql.gz'])
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(statSync(day).mode & 0o777).toBe(0o700)
    for (const f of ['data.sql.gz', 'schema.sql.gz', '../backup.log'])
      expect(statSync(path.join(day, f)).mode & 0o777).toBe(0o600)
    const data = gunzipSync(readFileSync(path.join(day, 'data.sql.gz'))).toString()
    expect(data).toContain('INSERT INTO "auth"."users"')
    expect(log()).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d [+-]\d{4} backup 2030-01-06 started/)
    expect(log()).toContain('backup 2030-01-06 done')
    expect(notice()).toBeNull()
  })

  it('dumps the linked project with --remote by default, schema with comments kept', () => {
    const r = run({ FILM_CLUB_BACKUP_TARGET: '' })
    expect(r.status, r.stderr).toBe(0)
    const calls = readFileSync(path.join(root, 'npx.calls'), 'utf8')
    expect(calls).toMatch(
      /^--no-install supabase db dump --remote --keep-comments -f \S+schema\.sql$/m,
    )
    expect(calls).toMatch(/^--no-install supabase db dump --remote --data-only -f \S+data\.sql$/m)
    expect(calls.trim().split('\n')).toHaveLength(2)
  })

  it('a dump failing mid-way leaves no dated folder, logs and notifies the real reason, no secret', () => {
    const r = run({ FAKE_NPX: 'fail-data' })
    expect(r.status).toBe(1)
    expect(entries()).toEqual(['backup.log'])
    expect(log()).toContain(
      'FAILED: dump of data.sql failed: failed to connect to postgresql://***@db.example',
    )
    expect(log()).toContain('PASSWORD=*** token sbp_***')
    for (const secret of ['hunter2', 'hunter3', 'sbp_0123']) expect(log()).not.toContain(secret)
    expect(log()).not.toContain('new version')
    const ps = notice()
    expect(ps).toContain("'Film club backup failed'")
    expect(ps).toContain('dump of data.sql failed')
    expect(ps).not.toContain('hunter2')
  })

  it.each([
    ['empty-data', 'data.sql is empty'],
    [
      'nomarker-data',
      "data.sql.gz is incomplete (no '-- PostgreSQL database dump complete' at the end)",
    ],
    ['noauth', 'data.sql has no rows for auth.users auth.identities'],
    ['noidentities', 'data.sql has no rows for auth.identities'],
  ])('refuses a bad dump (%s)', (mode, reason) => {
    const r = run({ FAKE_NPX: mode })
    expect(r.status).toBe(1)
    expect(entries()).toEqual(['backup.log'])
    expect(log()).toContain(`FAILED: ${reason}`)
    expect(notice()).toContain(reason.replaceAll("'", "''")) // PowerShell quoting
  })

  it('retries, then succeeds', () => {
    const r = run({ FAKE_NPX: 'fail-once', FILM_CLUB_BACKUP_TRIES: '2' })
    expect(r.status, r.stderr).toBe(0)
    expect(log()).toContain('attempt 1 of 2: dump of data.sql failed: network blip')
    expect(entries()).toEqual([DAY, 'backup.log'])
    expect(notice()).toBeNull()
  })

  it('keeps the newest 8 dated folders and ignores everything else', () => {
    const olds = Array.from({ length: 9 }, (_, i) => `2029-0${i + 1}-01`)
    oldFolders(...olds, 'notes', '2029-1-1', '2030-01-06-copy')
    writeFileSync(path.join(dir, '2020-01-01'), 'a file, not a folder')
    const r = run()
    expect(r.status, r.stderr).toBe(0)
    expect(entries()).toEqual([
      '2020-01-01',
      '2029-03-01',
      '2029-04-01',
      '2029-05-01',
      '2029-06-01',
      '2029-07-01',
      '2029-08-01',
      '2029-09-01',
      '2029-1-1',
      DAY,
      '2030-01-06-copy',
      'backup.log',
      'notes',
    ])
    expect(log()).toContain('deleted old backup 2029-01-01')
    expect(log()).toContain('deleted old backup 2029-02-01')
  })

  it('never deletes the backup just made, even when newer folders exist', () => {
    const newer = Array.from({ length: 9 }, (_, i) => `2030-0${i + 1}-15`)
    oldFolders(...newer)
    expect(run().status).toBe(0)
    expect(entries()).toEqual([DAY, ...newer.slice(2), 'backup.log'])
    expect(readdirSync(path.join(dir, DAY)).sort()).toEqual(['data.sql.gz', 'schema.sql.gz'])
  })

  it('honours FILM_CLUB_BACKUP_KEEP', () => {
    oldFolders('2029-01-01', '2029-02-01')
    expect(run({ FILM_CLUB_BACKUP_KEEP: '2' }).status).toBe(0)
    expect(entries()).toEqual(['2029-02-01', DAY, 'backup.log'])
  })

  it('never deletes old backups when the new one failed', () => {
    const olds = Array.from({ length: 9 }, (_, i) => `2029-0${i + 1}-01`)
    oldFolders(...olds)
    expect(run({ FAKE_NPX: 'empty-data' }).status).toBe(1)
    expect(entries()).toEqual([...olds, 'backup.log'])
  })

  it('cleans up after a killed run, putting back a folder caught mid-swap', () => {
    oldFolders('.incomplete-2030-01-06.abc', '.replaced-2029-12-30.xyz/2029-12-30')
    oldFolders('.replaced-2029-12-23.xyz/2029-12-23', '2029-12-23')
    expect(run().status).toBe(0)
    expect(readdirSync(dir).filter((e) => e.startsWith('.') && e !== '.lock')).toEqual([])
    expect(entries()).toEqual(['2029-12-23', '2029-12-30', DAY, 'backup.log'])
    expect(readFileSync(path.join(dir, '2029-12-30', 'data.sql.gz'), 'utf8')).toBe('old')
    expect(log()).toContain('restored 2029-12-30 from an interrupted run')
  })

  it('logs and notifies when stopped by SIGTERM (timeout or shutdown)', async () => {
    const child = spawn('bash', [SCRIPT], { env: envFor({ FAKE_NPX: 'hang' }) })
    const done = new Promise((resolve) => child.on('exit', resolve))
    while (!existsSync(path.join(root, 'npx.calls'))) await new Promise((r) => setTimeout(r, 20))
    child.kill('SIGTERM')
    expect(await done).toBe(1)
    expect(log()).toContain('FAILED: stopped by a signal')
    expect(notice()).toContain('stopped by a signal')
    expect(entries()).toEqual(['backup.log'])
  })

  it('makes an existing backups-only folder private', () => {
    oldFolders('2029-01-01')
    chmodSync(dir, 0o755)
    expect(run().status).toBe(0)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  })

  it('refuses, without changing it, a shared folder that holds other files', () => {
    oldFolders('notes')
    chmodSync(dir, 0o755)
    const r = run()
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('is not private (mode 755) and holds other files (notes)')
    expect(statSync(dir).mode & 0o777).toBe(0o755)
    expect(entries()).toEqual(['notes'])
  })

  it('a same-day rerun replaces that folder only once the new backup is verified', () => {
    oldFolders(DAY)
    expect(run({ FAKE_NPX: 'nomarker-data' }).status).toBe(1)
    expect(readFileSync(path.join(dir, DAY, 'data.sql.gz'), 'utf8')).toBe('old')
    expect(run().status).toBe(0)
    expect(readdirSync(path.join(dir, DAY)).sort()).toEqual(['data.sql.gz', 'schema.sql.gz'])
    expect(readFileSync(path.join(dir, DAY, 'data.sql.gz'))[0]).toBe(0x1f) // gzip magic
    expect(entries()).toEqual([DAY, 'backup.log'])
  })

  it('fails clearly when Docker is not running', () => {
    const r = run({ FAKE_DOCKER_DOWN: '1' })
    expect(r.status).toBe(1)
    expect(log()).toContain('FAILED: Docker is not running (waited 0s)')
    expect(notice()).toContain('Docker is not running')
  })

  it('only logs when powershell.exe is not reachable', () => {
    const r = run({ FAKE_NPX: 'empty-data', FILM_CLUB_BACKUP_POWERSHELL: path.join(root, 'none') })
    expect(r.status).toBe(1)
    expect(log()).toContain('(no Windows notification: powershell.exe not reachable)')
  })

  it.each([
    [{ FILM_CLUB_BACKUP_DIR: '' }, 'FILM_CLUB_BACKUP_DIR is empty'],
    [{ FILM_CLUB_BACKUP_DIR: '/' }, 'FILM_CLUB_BACKUP_DIR must not be /'],
    [{ FILM_CLUB_BACKUP_DIR: '/tmp/../' }, 'FILM_CLUB_BACKUP_DIR must not be /'],
    [{ FILM_CLUB_BACKUP_DIR: 'backups' }, 'FILM_CLUB_BACKUP_DIR must be an absolute path'],
    [
      { FILM_CLUB_BACKUP_DIR: path.join(REPO, 'backups') },
      'FILM_CLUB_BACKUP_DIR must be outside the repository',
    ],
    [{ FILM_CLUB_BACKUP_DIR: REPO }, 'FILM_CLUB_BACKUP_DIR must be outside the repository'],
    [{ FILM_CLUB_BACKUP_KEEP: '0' }, 'FILM_CLUB_BACKUP_KEEP must be a whole number from 1 to 999'],
    [{ FILM_CLUB_BACKUP_KEEP: 'all' }, 'FILM_CLUB_BACKUP_KEEP must be a whole number'],
    [{ FILM_CLUB_BACKUP_DATE: '06/01/2030' }, 'FILM_CLUB_BACKUP_DATE must be a real date'],
    [{ FILM_CLUB_BACKUP_DATE: '../../etc' }, 'FILM_CLUB_BACKUP_DATE must be a real date'],
    [{ FILM_CLUB_BACKUP_DATE: '2026-13-45' }, 'FILM_CLUB_BACKUP_DATE must be a real date'],
    [{ FILM_CLUB_BACKUP_DATE: '2030-02-30' }, 'FILM_CLUB_BACKUP_DATE must be a real date'],
    [{ FILM_CLUB_BACKUP_TARGET: 'prod' }, 'FILM_CLUB_BACKUP_TARGET must be remote or local'],
    [{ FILM_CLUB_BACKUP_TRIES: '0' }, 'FILM_CLUB_BACKUP_TRIES must be at least 1'],
  ])('refuses bad settings %o', (env, reason) => {
    const r = run(env)
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`FAILED: ${reason}`)
    expect(notice()).toContain(reason)
    expect(existsSync(dir)).toBe(false)
    expect(existsSync(path.join(root, 'npx.calls'))).toBe(false)
  })

  it('creates nothing when refusing a folder inside the repository', () => {
    const inRepo = path.join(REPO, 'bk-test-should-not-exist')
    const r = run({ FILM_CLUB_BACKUP_DIR: inRepo })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('must be outside the repository')
    expect(existsSync(inRepo)).toBe(false)
  })

  it('a local drill defaults to ~/film-club-backups-local and refuses the real folder', () => {
    expect(run({ FILM_CLUB_BACKUP_DIR: undefined }).status).toBe(0)
    expect(readdirSync(path.join(root, 'film-club-backups-local'))).toContain(DAY)
    expect(existsSync(path.join(root, 'film-club-backups'))).toBe(false)
    const r = run({ FILM_CLUB_BACKUP_DIR: path.join(root, 'film-club-backups') })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('a local-stack backup must not go into')
    expect(existsSync(path.join(root, 'film-club-backups'))).toBe(false)
  })

  it('shows only printable ASCII in the notification, the full text on stderr', () => {
    const r = run({ FILM_CLUB_BACKUP_KEEP: 'it’s 八' })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain("not 'it’s 八'")
    const line =
      notice()
        ?.split('\n')
        .find((l) => l.includes('ShowBalloonTip')) ?? ''
    expect(line).toContain("not ''its ''")
    expect(line).toMatch(/^[\x20-\x7e]+$/)
  })

  it('refuses the home folder itself', () => {
    const r = run({ FILM_CLUB_BACKUP_DIR: root })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('must not be your home folder itself')
  })
})
