// The chooser rotation (plan 6). Points and owed turns are computed, never
// stored. computeStandings is mirrored by the SQL view rotation_standings
// (app.rotation_replay); a Deno test checks both agree on the same data.
// No imports on purpose: the Deno test imports this file as it is.

export type RotationFilmKind = 'normal' | 'democratico' | 'cinema' | 'maratona'

export interface RotationFilm {
  id: number
  screenedOn: string // YYYY-MM-DD
  dayOrder: number
  kind: RotationFilmKind
  assignedId: string
  turnHolderId: string | null
  presentIds: string[]
}

export interface RotationAdjustment {
  id: number
  profileId: string
  delta: number | null
  setTo: number | null
  clearOwedTurn: boolean
  effectiveAt: string // ISO timestamp
}

export interface RotationPass {
  weekStart: string // a Monday, YYYY-MM-DD
  profileId: string
}

export interface RotationInput {
  /** app_settings.rotation_epoch (go-live date); null = not started. */
  epoch: string | null
  /** Today in Europe/Lisbon, YYYY-MM-DD. */
  today: string
  /** Who is in the rotation: profiles that aren't viewers or system profiles. */
  people: string[]
  films: RotationFilm[]
  adjustments: RotationAdjustment[]
  passes: RotationPass[]
}

export interface Standing {
  profileId: string
  points: number
  /** 1 = first in line among owed turns; null = no owed turn. */
  owedRank: number | null
  /** Date of the Democrático they missed. */
  owedSince: string | null
}

export interface Standings {
  /** Monday of the week the next chooser is for. */
  weekStart: string
  /** In `people` order. */
  standings: Standing[]
}

const DAY_MS = 86_400_000

/** 2026-11-14 → 2026/11/14, as dates are shown everywhere. */
export const ymd = (date: string) => date.replaceAll('-', '/')
const lisbon = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon' })

/** The Europe/Lisbon calendar date (YYYY-MM-DD) of an instant. */
export const lisbonDate = (at: Date | string = new Date()) => lisbon.format(new Date(at))

/** The Monday of the Mon–Sun week holding `date`. */
export function mondayOf(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const t = Date.UTC(y, m - 1, d, 12)
  return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10)
}

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

const counts = (kind: RotationFilmKind) => kind === 'normal' || kind === 'democratico'

/**
 * The week "who's next" is for: this week, unless a normal or Democrático
 * screening has already happened in it (on or after the epoch), then next week.
 */
export function comingWeek(today: string, epoch: string, films: RotationFilm[]): string {
  const monday = mondayOf(today)
  const from = monday > epoch ? monday : epoch
  const done = films.some((f) => counts(f.kind) && f.screenedOn >= from && f.screenedOn <= today)
  return done ? addDays(monday, 7) : monday
}

type Event =
  | { key: [string, number, number, number]; type: 'pass'; pass: RotationPass }
  | { key: [string, number, number, number]; type: 'adjustment'; adj: RotationAdjustment }
  | { key: [string, number, number, number]; type: 'film'; film: RotationFilm }

/**
 * Replays everything since the epoch (plan 6.2). Events run in date order; on
 * the same date passes (placed on their Monday) come first, then adjustments
 * (by id), then films (by day_order), so a pass or a staff clear dated on a
 * screening's date applies before that screening. Counted: normal and Democrático films
 * from the epoch to today, adjustments from the epoch to today, passes from
 * the epoch up to the coming week. Null when there is no epoch or it is still
 * in the future.
 */
export function computeStandings(input: RotationInput): Standings | null {
  const { epoch, today } = input
  if (!epoch || today < epoch) return null
  const weekStart = comingWeek(today, epoch, input.films)

  const events: Event[] = [
    ...input.passes
      .filter((p) => p.weekStart >= epoch && p.weekStart <= weekStart)
      .map((pass): Event => ({ key: [pass.weekStart, 0, 0, 0], type: 'pass', pass })),
    ...input.adjustments
      .map((adj) => ({ adj, date: lisbonDate(adj.effectiveAt) }))
      .filter(({ date }) => date >= epoch && date <= today)
      .map(({ adj, date }): Event => ({
        key: [date, 1, adj.id, 0], // by id, like the SQL (timestamps have microseconds JS lacks)
        type: 'adjustment',
        adj,
      })),
    ...input.films
      .filter((f) => counts(f.kind) && f.screenedOn >= epoch && f.screenedOn <= today)
      .map((film): Event => ({
        key: [film.screenedOn, 2, film.dayOrder, film.id],
        type: 'film',
        film,
      })),
  ]
  events.sort((a, b) => {
    if (a.key[0] !== b.key[0]) return a.key[0] < b.key[0] ? -1 : 1
    for (let i = 1; i < 4; i++) {
      const diff = (a.key[i] as number) - (b.key[i] as number)
      if (diff) return diff
    }
    return 0
  })

  const members = new Set(input.people)
  const points = new Map<string, number>()
  const owed: { id: string; since: string }[] = [] // oldest first
  const unOwe = (id: string) => {
    const i = owed.findIndex((o) => o.id === id)
    if (i >= 0) owed.splice(i, 1)
  }
  for (const e of events) {
    if (e.type === 'pass') {
      unOwe(e.pass.profileId) // passing clears an owed turn
    } else if (e.type === 'adjustment') {
      const { profileId, setTo, delta } = e.adj
      if (setTo != null) points.set(profileId, setTo)
      // Never below 0 (decision R2).
      else if (delta != null)
        points.set(profileId, Math.max(0, (points.get(profileId) ?? 0) + delta))
      if (e.adj.clearOwedTurn) unOwe(profileId)
    } else {
      const { film } = e
      // F8: first in line and absent again: the owed turn lapses (points kept).
      // Only a known absence (someone in the rotation marked present), on a later day.
      const lapsed =
        owed.length > 0 &&
        !film.presentIds.includes(owed[0].id) &&
        film.presentIds.some((id) => members.has(id)) &&
        owed[0].since < film.screenedOn
          ? owed.shift()!.id
          : null
      for (const id of film.presentIds) points.set(id, (points.get(id) ?? 0) + 1)
      if (film.kind === 'normal') {
        points.set(film.assignedId, 0) // after the +1, even if absent
        unOwe(film.assignedId) // they took their turn
      } else if (
        film.turnHolderId &&
        members.has(film.turnHolderId) && // F11: only rotation members are owed
        film.turnHolderId !== lapsed && // just lapsed: not owed again
        !owed.some((o) => o.id === film.turnHolderId)
      ) {
        owed.push({ id: film.turnHolderId, since: film.screenedOn }) // nobody resets
      }
    }
  }

  return {
    weekStart,
    standings: input.people.map((id) => {
      const i = owed.findIndex((o) => o.id === id)
      return {
        profileId: id,
        points: points.get(id) ?? 0,
        owedRank: i >= 0 ? i + 1 : null,
        owedSince: i >= 0 ? owed[i].since : null,
      }
    }),
  }
}

/** Owed turns first (oldest first), then points (highest first), then name. */
export function orderStandings<T extends Standing>(rows: T[], name: (id: string) => string): T[] {
  return [...rows].sort(
    (a, b) =>
      (a.owedRank ?? Infinity) - (b.owedRank ?? Infinity) ||
      b.points - a.points ||
      name(a.profileId).localeCompare(name(b.profileId)),
  )
}

/**
 * Where a points pick comes from (F7): the rotation members present at the
 * last counted screening and not passing (count), or everyone when nobody in
 * the rotation was marked present there ('unmarked') or all of them pass ('passed').
 */
export type NextUpBasis =
  { kind: 'present'; count: number } | { kind: 'unmarked' } | { kind: 'passed' }

export type NextUp =
  | { kind: 'decided' | 'owed'; ids: [string] }
  | { kind: 'points'; ids: [string]; basis?: NextUpBasis }
  | { kind: 'tie'; ids: string[]; basis?: NextUpBasis }
  | { kind: 'none'; ids: [] }

/**
 * Who chooses in the coming week (plan 6.2): a staff decision (rotation_next)
 * wins; else the oldest owed turn; else the most points among those present
 * at the last normal or Democrático screening (`present`; null = none since
 * the epoch, so everyone). People passing that week are skipped. Equal top
 * points with no owed turn is a tie. A display rule only: nothing enforces it.
 */
export function nextUp(
  rows: Standing[],
  passing: Set<string>,
  decided: string | null,
  present: string[] | null = null,
): NextUp {
  if (decided) return { kind: 'decided', ids: [decided] }
  const free = rows.filter((r) => !passing.has(r.profileId))
  const owed = free.filter((r) => r.owedRank != null).sort((a, b) => a.owedRank! - b.owedRank!)
  if (owed.length > 0) return { kind: 'owed', ids: [owed[0].profileId] }
  if (free.length === 0) return { kind: 'none', ids: [] }
  // rows are rotation members only, so viewers and system profiles never count.
  const there = present && rows.filter((r) => present.includes(r.profileId))
  const eligible = there?.filter((r) => !passing.has(r.profileId))
  let pool = free
  let basis: NextUpBasis | undefined
  if (there) {
    if (there.length === 0) basis = { kind: 'unmarked' }
    else if (eligible!.length === 0) basis = { kind: 'passed' }
    else [pool, basis] = [eligible!, { kind: 'present', count: eligible!.length }]
  }
  const top = Math.max(...pool.map((r) => r.points))
  const ids = pool.filter((r) => r.points === top).map((r) => r.profileId)
  return ids.length === 1 ? { kind: 'points', ids: [ids[0]], basis } : { kind: 'tie', ids, basis }
}
