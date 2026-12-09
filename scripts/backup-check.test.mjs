// @vitest-environment node
// scripts/backup-check.sh against temp folders with a fake powershell.exe; today
// is injected (FILM_CLUB_BACKUP_DATE), never the real date.
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = fileURLToPath(new URL('./backup-check.sh', import.meta.url))
const BACKUP = fileURLToPath(new URL('./backup.sh', import.meta.url))
const TODAY = '2030-01-15'

/** @type {string} */
let root
/** @type {string} */
let dir
/** @type {string} */
let ps

/** @param {string} file @param {string} body */
function exe(file, body) {
  writeFileSync(file, body)
  chmodSync(file, 0o755)
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'backup-check-test-'))
  dir = path.join(root, 'backups')
  ps = path.join(root, 'powershell.exe')
  exe(ps, `#!/bin/sh\nprintf '%s\\n' "$@" > "${root}/ps.args"\n`)
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

/** @param {Record<string, string | undefined>} [env] */
function envFor(env = {}) {
  const all = {
    PATH: '/usr/bin:/bin',
    HOME: root,
    FILM_CLUB_BACKUP_DIR: dir,
    FILM_CLUB_BACKUP_DATE: TODAY,
    FILM_CLUB_BACKUP_POWERSHELL: ps,
    ...env,
  }
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined))
}
/** @param {Record<string, string | undefined>} [env] */
const run = (env) => spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: envFor(env) })

const logFile = () => path.join(dir, 'backup.log')
const log = () => (existsSync(logFile()) ? readFileSync(logFile(), 'utf8') : '')
/** The notification's [title, text], or null if powershell.exe was never called. */
function notice() {
  const f = path.join(root, 'ps.args')
  if (!existsSync(f)) return null
  const args = readFileSync(f, 'utf8').trim().split('\n')
  const cmd = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le')
  const m = cmd.match(/ShowBalloonTip\(30000, '(.*)', '(.*)', /)
  return m && [m[1], m[2]]
}
/**
 * A dated folder holding the given dump files (default both).
 * @param {string} name
 * @param {string[]} [files]
 */
function folder(name, files = ['schema.sql.gz', 'data.sql.gz']) {
  mkdirSync(path.join(dir, name), { recursive: true })
  for (const f of files) writeFileSync(path.join(dir, name, f), 'x')
}
/**
 * Runs `flock <lock> sleep <s>` in its own process group and resolves, once it
 * holds the lock, with a function that kills the group (the sleep holds the lock too).
 */
async function holdLock(s = '10') {
  const lock = path.join(dir, '.lock')
  const holder = spawn('flock', [lock, 'sleep', s], { detached: true, stdio: 'ignore' })
  while (spawnSync('flock', ['-n', lock, 'true']).status === 0)
    await new Promise((r) => setTimeout(r, 20))
  return () => {
    try {
      process.kill(-(holder.pid ?? 0), 'SIGKILL')
    } catch {
      // already gone
    }
  }
}
/** @param {Record<string, string | undefined>} [env] */
function runBackup(env) {
  const bin = path.join(root, 'bin')
  mkdirSync(bin, { recursive: true })
  exe(path.join(bin, 'npx'), '#!/bin/sh\nexit 1\n')
  exe(path.join(bin, 'docker'), '#!/bin/sh\nexit 1\n') // so the backup stops right after the lock
  return spawnSync('bash', [BACKUP], {
    encoding: 'utf8',
    env: envFor({
      PATH: `${bin}:/usr/bin:/bin`,
      FILM_CLUB_BACKUP_TARGET: 'local',
      FILM_CLUB_BACKUP_WAIT: '0',
      ...env,
    }),
  })
}

describe('backup-check.sh', () => {
  it('a fresh backup: exit 0, no notification, nothing logged', () => {
    folder('2030-01-13')
    const r = run()
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain('newest 2030-01-13 is 2 days old (limit 8)')
    expect(notice()).toBeNull()
    expect(log()).toBe('')
  })

  it('9 days old: notification with the age, logged, exit 1', () => {
    folder('2029-12-30')
    folder('2030-01-06')
    const r = run()
    expect(r.status).toBe(1)
    expect(notice()).toEqual([
      'Film club backup is 9 days old',
      `Newest complete backup: 2030-01-06 in ${dir}. The weekly backup may have stopped; see backup.log there.`,
    ])
    expect(log()).toMatch(
      /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d [+-]\d{4} CHECK: Film club backup is 9 days old: /,
    )
  })

  it('exactly 8 days old is still fine (weekly plus a day of grace)', () => {
    folder('2030-01-07')
    expect(run().status).toBe(0)
    expect(notice()).toBeNull()
  })

  it('counts whole days across a DST change', () => {
    folder('2030-03-28')
    const env = { TZ: 'Europe/Lisbon' } // clocks go forward on 31 March 2030
    expect(run({ ...env, FILM_CLUB_BACKUP_DATE: '2030-04-05' }).status).toBe(0)
    expect(run({ ...env, FILM_CLUB_BACKUP_DATE: '2030-04-06' }).status).toBe(1)
    expect(notice()?.[0]).toBe('Film club backup is 9 days old')
  })

  it('honours FILM_CLUB_BACKUP_MAX_AGE_DAYS', () => {
    folder('2030-01-12')
    expect(run({ FILM_CLUB_BACKUP_MAX_AGE_DAYS: '3' }).status).toBe(0)
    expect(run({ FILM_CLUB_BACKUP_MAX_AGE_DAYS: '2' }).status).toBe(1)
    expect(notice()?.[0]).toBe('Film club backup is 3 days old')
  })

  it('ignores folders missing or with an empty dump, bad names, unreal or future dates, and files', () => {
    folder('2029-12-01') // the only valid one
    folder('2030-01-14', ['data.sql.gz'])
    folder('2030-01-13', ['schema.sql.gz'])
    folder('2030-01-12', [])
    folder('2030-02-30')
    folder('2030-1-14')
    folder('2030-01-14-copy')
    folder('notes')
    folder('2030-02-01') // after today
    folder('.incomplete-2030-01-14.abc')
    writeFileSync(path.join(dir, '2030-01-11'), 'a file, not a folder')
    folder('2030-01-10')
    writeFileSync(path.join(dir, '2030-01-10', 'schema.sql.gz'), '')
    writeFileSync(logFile(), 'old line\n')
    const r = run()
    expect(r.status).toBe(1)
    expect(notice()?.[0]).toBe('Film club backup is 45 days old')
    expect(notice()?.[1]).toContain('Newest complete backup: 2029-12-01')
    expect(log()).toMatch(/^old line\n.* CHECK: Film club backup is 45 days old: /)
  })

  it('no dated folders: "no backup found", logged, exit 1', () => {
    folder('notes')
    const r = run()
    expect(r.status).toBe(1)
    expect(notice()).toEqual([
      'Film club backup: no backup found',
      `No complete backup in ${dir}. See backup.log there.`,
    ])
    expect(log()).toContain('CHECK: Film club backup: no backup found')
  })

  it('an empty folder: "no backup found"', () => {
    mkdirSync(dir)
    expect(run().status).toBe(1)
    expect(notice()?.[0]).toBe('Film club backup: no backup found')
  })

  it('a missing folder: "no backup found" on stderr and as a notice; the folder is not created', () => {
    const r = run()
    expect(r.status).toBe(1)
    expect(notice()).toEqual([
      'Film club backup: no backup found',
      `${dir} does not exist. Is the weekly backup installed?`,
    ])
    expect(r.stderr).toContain('CHECK: Film club backup: no backup found')
    expect(existsSync(dir)).toBe(false)
  })

  it('defaults to ~/film-club-backups', () => {
    expect(run({ FILM_CLUB_BACKUP_DIR: undefined }).status).toBe(1)
    expect(notice()?.[1]).toBe(
      `${path.join(root, 'film-club-backups')} does not exist. Is the weekly backup installed?`,
    )
  })

  it.each([
    [
      { FILM_CLUB_BACKUP_MAX_AGE_DAYS: 'eight' },
      "FILM_CLUB_BACKUP_MAX_AGE_DAYS must be a whole number from 1 to 999, not 'eight'",
    ],
    [
      { FILM_CLUB_BACKUP_MAX_AGE_DAYS: '0' },
      'FILM_CLUB_BACKUP_MAX_AGE_DAYS must be a whole number',
    ],
    [
      { FILM_CLUB_BACKUP_MAX_AGE_DAYS: '-1' },
      'FILM_CLUB_BACKUP_MAX_AGE_DAYS must be a whole number',
    ],
    [
      { FILM_CLUB_BACKUP_DATE: '15/01/2030' },
      'FILM_CLUB_BACKUP_DATE must be a real date as YYYY-MM-DD',
    ],
    [{ FILM_CLUB_BACKUP_DATE: '2030-02-30' }, 'FILM_CLUB_BACKUP_DATE must be a real date'],
    [{ FILM_CLUB_BACKUP_DIR: '' }, 'FILM_CLUB_BACKUP_DIR is empty'],
    [{ FILM_CLUB_BACKUP_DIR: 'backups' }, 'FILM_CLUB_BACKUP_DIR must be an absolute path'],
  ])('refuses bad settings %o with a notice and exit 1', (env, reason) => {
    folder('2030-01-13')
    const r = run(env)
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`CHECK: Film club backup check failed: ${reason}`)
    expect(notice()?.[0]).toBe('Film club backup check failed')
    expect(notice()?.[1]).toContain(reason.replaceAll("'", "''")) // PowerShell quoting
  })

  it('a backup "folder" that is a file fails clearly', () => {
    writeFileSync(dir, 'oops')
    expect(run().status).toBe(1)
    expect(notice()).toEqual(['Film club backup check failed', `${dir} exists but is not a folder`])
  })

  it('powershell.exe unreachable: logged, still exit 1', () => {
    folder('2030-01-01')
    const r = run({ FILM_CLUB_BACKUP_POWERSHELL: path.join(root, 'none') })
    expect(r.status).toBe(1)
    expect(log()).toContain('CHECK: Film club backup is 14 days old')
    expect(log()).toContain('(no Windows notification: powershell.exe not reachable)')
  })

  it('powershell.exe failing: logged, still exit 1', () => {
    exe(ps, '#!/bin/sh\nexit 3\n')
    folder('2030-01-01')
    expect(run().status).toBe(1)
    expect(log()).toContain('(Windows notification failed to show)')
  })

  it('warns about a stale backup even while a (possibly hung) backup holds the lock', async () => {
    folder('2028-12-11') // 400 days old
    const release = await holdLock()
    try {
      const r = run()
      expect(r.status).toBe(1)
      expect(notice()?.[0]).toBe('Film club backup is 400 days old')
      expect(notice()?.[1]).toContain('A backup is running now (or hung).')
      expect(log()).toContain('CHECK: Film club backup is 400 days old')
    } finally {
      release()
    }
  })

  it('stays quiet about a fresh backup while a backup holds the lock', async () => {
    folder('2030-01-13')
    const release = await holdLock()
    try {
      const r = run()
      expect(r.status, r.stderr).toBe(0)
      expect(notice()).toBeNull()
      expect(log()).toBe('')
    } finally {
      release()
    }
  })

  it('a folder it cannot list fails with "cannot read", not "no backup found"', () => {
    folder('2030-01-13')
    chmodSync(dir, 0o300)
    try {
      expect(run().status).toBe(1)
      expect(notice()).toEqual(['Film club backup check failed', `cannot read ${dir} (mode 300)`])
    } finally {
      chmodSync(dir, 0o700)
    }
  })

  it('without backup-lib.sh it says so on stderr and exits 1', () => {
    const copy = path.join(root, 'backup-check.sh')
    exe(copy, readFileSync(SCRIPT, 'utf8'))
    const r = spawnSync('bash', [copy], { encoding: 'utf8', env: envFor() })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(`backup-check.sh: cannot read ${root}/backup-lib.sh`)
  })
})

describe('backup.sh lock wait', () => {
  it('a backup starting while another process briefly holds the lock waits instead of failing', async () => {
    mkdirSync(dir)
    const release = await holdLock('1')
    const r = runBackup()
    release()
    expect(r.stderr).not.toContain('another backup is already running')
    expect(r.stderr).toContain(`backup ${TODAY} started`)
    expect(r.stderr).toContain('FAILED: Docker is not running')
  })

  it('gives up after FILM_CLUB_BACKUP_LOCK_WAIT seconds when the lock stays held', async () => {
    mkdirSync(dir)
    const release = await holdLock()
    try {
      const r = runBackup({ FILM_CLUB_BACKUP_LOCK_WAIT: '1' })
      expect(r.status).toBe(1)
      expect(r.stderr).toContain('FAILED: another backup is already running')
      expect(notice()?.[1]).toBe('another backup is already running')
    } finally {
      release()
    }
  })

  it('refuses a bad FILM_CLUB_BACKUP_LOCK_WAIT', () => {
    const r = runBackup({ FILM_CLUB_BACKUP_LOCK_WAIT: 'soon' })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(
      "FAILED: FILM_CLUB_BACKUP_LOCK_WAIT must be a whole number, not 'soon'",
    )
  })
})
