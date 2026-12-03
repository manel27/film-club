import { describe, expect, it } from 'vitest'
import {
  comingWeek,
  computeStandings,
  lisbonDate,
  nextUp,
  orderStandings,
  type RotationAdjustment,
  type RotationFilm,
  type RotationInput,
  type RotationPass,
} from './rotation'

// Plan 6.3: four members, go-live on Monday 2026-03-02, screenings on Saturdays.
const EPOCH = '2026-03-02'
const WEEK = ['2026-03-02', '2026-03-09', '2026-03-16', '2026-03-23', '2026-03-30']
const SAT = ['2026-03-07', '2026-03-14', '2026-03-21', '2026-03-28']
const PEOPLE = ['ana', 'bea', 'gui', 'rocha']

let nextId = 1
const film = (f: Partial<RotationFilm> & Pick<RotationFilm, 'screenedOn' | 'assignedId'>) => ({
  id: nextId++,
  dayOrder: 1,
  kind: 'normal' as const,
  turnHolderId: null,
  presentIds: [],
  ...f,
})
const adj = (a: Partial<RotationAdjustment> & Pick<RotationAdjustment, 'profileId'>) => ({
  id: nextId++,
  delta: null,
  setTo: null,
  clearOwedTurn: false,
  effectiveAt: '2026-03-02T00:00:00Z',
  ...a,
})
const pass = (weekStart: string, profileId: string): RotationPass => ({ weekStart, profileId })

const START = [
  adj({ profileId: 'ana', setTo: 3 }),
  adj({ profileId: 'bea', setTo: 2 }),
  adj({ profileId: 'gui', setTo: 2 }),
  adj({ profileId: 'rocha', setTo: 0 }),
]
const W1 = film({ screenedOn: SAT[0], assignedId: 'ana', presentIds: ['ana', 'bea', 'gui'] })
const W2 = film({
  screenedOn: SAT[1],
  kind: 'democratico',
  assignedId: 'rocha',
  turnHolderId: 'bea',
  presentIds: ['ana', 'gui', 'rocha'],
})
const W3 = film({ screenedOn: SAT[2], assignedId: 'bea', presentIds: PEOPLE })
const W4 = film({ screenedOn: SAT[3], assignedId: 'gui', presentIds: ['gui', 'rocha'] })

function run(today: string, more: Partial<RotationInput> = {}) {
  const result = computeStandings({
    epoch: EPOCH,
    today,
    people: PEOPLE,
    films: [],
    adjustments: START,
    passes: [],
    ...more,
  })
  if (!result) throw new Error('no standings')
  const points = Object.fromEntries(result.standings.map((s) => [s.profileId, s.points]))
  const owed = orderStandings(
    result.standings.filter((s) => s.owedRank != null),
    (id) => id,
  ).map((s) => s.profileId)
  return { ...result, points, owed }
}

/** "Who's next" for the coming week of a run. */
function next(
  r: ReturnType<typeof run>,
  passes: RotationPass[] = [],
  decided: string | null = null,
) {
  const passing = new Set(passes.filter((p) => p.weekStart === r.weekStart).map((p) => p.profileId))
  return nextUp(r.standings, passing, decided)
}

describe('worked example (plan 6.3)', () => {
  it('starts from the staff starting values', () => {
    const r = run('2026-03-02')
    expect(r.points).toEqual({ ana: 3, bea: 2, gui: 2, rocha: 0 })
    expect(r.weekStart).toBe(WEEK[0])
    expect(next(r)).toEqual({ kind: 'points', ids: ['ana'] })
  })

  it('week 1: normal, Ana chooses → Ana resets; Bea/Gui tie, the group picks Bea', () => {
    const r = run(SAT[0], { films: [W1] })
    expect(r.points).toEqual({ ana: 0, bea: 3, gui: 3, rocha: 0 })
    expect(r.weekStart).toBe(WEEK[1])
    expect(orderStandings(r.standings, (id) => id).map((s) => s.profileId)).toEqual([
      'bea',
      'gui',
      'ana',
      'rocha',
    ])
    expect(next(r)).toEqual({ kind: 'tie', ids: ['bea', 'gui'] })
    expect(next(r, [], 'bea')).toEqual({ kind: 'decided', ids: ['bea'] })
  })

  it('week 2: Democrático resets nobody and gives Bea an owed turn that beats higher points', () => {
    const r = run(SAT[1], { films: [W1, W2] })
    expect(r.points).toEqual({ ana: 1, bea: 3, gui: 4, rocha: 1 })
    expect(r.owed).toEqual(['bea'])
    expect(r.standings.find((s) => s.profileId === 'bea')?.owedSince).toBe(SAT[1])
    expect(orderStandings(r.standings, (id) => id)[0].profileId).toBe('bea')
    expect(next(r)).toEqual({ kind: 'owed', ids: ['bea'] })
  })

  it('week 3: Bea chooses a normal screening → she resets and her owed turn clears', () => {
    const r = run(SAT[2], { films: [W1, W2, W3] })
    expect(r.points).toEqual({ ana: 2, bea: 0, gui: 5, rocha: 2 })
    expect(r.owed).toEqual([])
    expect(next(r)).toEqual({ kind: 'points', ids: ['gui'] })
  })

  it('week 4: a passer still gains +1 when present, and is skipped for the week passed', () => {
    const passes = [pass(WEEK[4], 'rocha')] // recorded during week 4
    const r = run(SAT[3], { films: [W1, W2, W3, W4], passes })
    expect(r.points).toEqual({ ana: 2, bea: 0, gui: 0, rocha: 3 })
    expect(r.weekStart).toBe(WEEK[4])
    expect(next(r, passes)).toEqual({ kind: 'points', ids: ['ana'] })
  })

  it('variant of week 3: Bea passes → owed turn cleared, Gui (4) chooses, Bea keeps 3', () => {
    const passes = [pass(WEEK[2], 'bea')]
    const before = run('2026-03-15', { films: [W1, W2], passes })
    expect(before.weekStart).toBe(WEEK[2])
    expect(before.owed).toEqual([])
    expect(before.points.bea).toBe(3)
    expect(next(before, passes)).toEqual({ kind: 'points', ids: ['gui'] })

    // Gui chooses week 3 without Bea; afterwards she has no special priority.
    const w3 = film({ screenedOn: SAT[2], assignedId: 'gui', presentIds: ['ana', 'gui', 'rocha'] })
    const after = run(SAT[2], { films: [W1, W2, w3], passes })
    expect(after.points).toEqual({ ana: 2, bea: 3, gui: 0, rocha: 2 })
    expect(after.owed).toEqual([])
    expect(next(after)).toEqual({ kind: 'points', ids: ['bea'] })
  })
})

describe('rules (plan 6.1)', () => {
  it('normal: everyone present +1, the chooser resets to 0 even if absent (6.4)', () => {
    const f = film({ screenedOn: SAT[0], assignedId: 'gui', presentIds: ['ana', 'bea'] })
    expect(run(SAT[0], { films: [f] }).points).toEqual({ ana: 4, bea: 3, gui: 0, rocha: 0 })
  })

  it('Democrático: nobody resets, everyone present +1 (proposer too)', () => {
    const f = film({
      screenedOn: SAT[0],
      kind: 'democratico',
      assignedId: 'ana',
      presentIds: ['ana', 'rocha'],
    })
    const r = run(SAT[0], { films: [f] })
    expect(r.points).toEqual({ ana: 4, bea: 2, gui: 2, rocha: 1 })
    expect(r.owed).toEqual([]) // no turn-holder recorded (as for history)
  })

  it('Cinema and Maratona change no points and no owed turns (6.4)', () => {
    const films = [
      W2,
      film({ screenedOn: SAT[2], kind: 'cinema', assignedId: 'bea', presentIds: PEOPLE }),
      film({
        screenedOn: SAT[2],
        dayOrder: 2,
        kind: 'maratona',
        assignedId: 'bea',
        presentIds: PEOPLE,
      }),
    ]
    const r = run(SAT[2], { films })
    expect(r.points).toEqual({ ana: 4, bea: 2, gui: 3, rocha: 1 })
    expect(r.owed).toEqual(['bea'])
    // A week with only a cinema trip still waits for its chooser.
    expect(r.weekStart).toBe(WEEK[2])
  })

  it('absent people keep their points', () => {
    const f = film({ screenedOn: SAT[0], assignedId: 'ana', presentIds: [] })
    expect(run(SAT[0], { films: [f] }).points).toEqual({ ana: 0, bea: 2, gui: 2, rocha: 0 })
  })

  it('a passer keeps their points and is skipped; the next highest chooses', () => {
    const passes = [pass(WEEK[0], 'ana')]
    const r = run('2026-03-03', { passes })
    expect(r.points.ana).toBe(3)
    expect(next(r, passes)).toEqual({ kind: 'tie', ids: ['bea', 'gui'] })
  })

  it('everyone starts at 0 at go-live; adjustments set or correct points', () => {
    expect(run(EPOCH, { adjustments: [] }).points).toEqual({ ana: 0, bea: 0, gui: 0, rocha: 0 })
    const adjustments = [
      ...START,
      adj({ profileId: 'ana', delta: -2, effectiveAt: '2026-03-03T10:00:00Z' }),
      adj({ profileId: 'bea', delta: 3, effectiveAt: '2026-03-03T10:00:00Z' }),
      adj({ profileId: 'gui', setTo: 7, effectiveAt: '2026-03-03T11:00:00Z' }),
    ]
    expect(run('2026-03-03', { adjustments }).points).toEqual({ ana: 1, bea: 5, gui: 7, rocha: 0 })
  })

  it('points never go below 0 (R2): the floor applies after each correction', () => {
    const adjustments = [
      ...START,
      adj({ profileId: 'bea', delta: -5, effectiveAt: '2026-03-03T10:00:00Z' }), // 2 → 0, not -3
      adj({ profileId: 'bea', delta: 1, effectiveAt: '2026-03-03T11:00:00Z' }), // 0 → 1
    ]
    expect(run('2026-03-03', { adjustments }).points.bea).toBe(1)
  })

  it('a −5 correction on 2 points leaves 0; a later screening attended makes it 1', () => {
    const adjustments = [
      ...START,
      adj({ profileId: 'bea', delta: -5, effectiveAt: '2026-03-03T10:00:00Z' }),
    ]
    expect(run('2026-03-03', { adjustments }).points.bea).toBe(0)
    const attended = film({ screenedOn: SAT[0], assignedId: 'ana', presentIds: ['bea'] })
    expect(run(SAT[0], { adjustments, films: [attended] }).points.bea).toBe(1)
  })

  it('same-day adjustments run in entry (id) order, whatever their time', () => {
    const later = adj({ profileId: 'ana', setTo: 8, effectiveAt: '2026-03-03T20:00:00Z' })
    const earlier = adj({ profileId: 'ana', delta: 1, effectiveAt: '2026-03-03T09:00:00Z' })
    expect(run('2026-03-03', { adjustments: [...START, earlier, later] }).points.ana).toBe(9)
    expect(run('2026-03-03', { adjustments: [...START, later, earlier] }).points.ana).toBe(9)
  })

  it('ignores films, adjustments and passes before the epoch, and films after today', () => {
    const r = run(SAT[0], {
      films: [
        film({ screenedOn: '2026-02-28', assignedId: 'bea', presentIds: PEOPLE }),
        film({ screenedOn: '2026-03-08', assignedId: 'gui', presentIds: PEOPLE }), // tomorrow
        W1,
      ],
      adjustments: [
        ...START,
        adj({ profileId: 'rocha', setTo: 9, effectiveAt: '2026-03-01T12:00:00Z' }),
      ],
      passes: [pass('2026-02-23', 'bea')],
    })
    expect(r.points).toEqual({ ana: 0, bea: 3, gui: 3, rocha: 0 })
  })

  it('is not started without an epoch, or before it', () => {
    const base = { people: PEOPLE, films: [], adjustments: [], passes: [] }
    expect(computeStandings({ ...base, epoch: null, today: SAT[0] })).toBeNull()
    expect(computeStandings({ ...base, epoch: EPOCH, today: '2026-03-01' })).toBeNull()
  })

  it('only people in the rotation are listed (present outsiders are ignored)', () => {
    const f = film({ screenedOn: SAT[0], assignedId: 'cinema', presentIds: ['ana', 'viewer'] })
    const r = run(SAT[0], { films: [f] })
    expect(r.standings.map((s) => s.profileId)).toEqual(PEOPLE)
    expect(r.points.ana).toBe(4)
  })
})

describe('edge cases (plan 6.4)', () => {
  const demo = (date: string, holder: string, order = 1) =>
    film({
      screenedOn: date,
      dayOrder: order,
      kind: 'democratico',
      assignedId: 'gui',
      turnHolderId: holder,
    })

  it('several owed turns: oldest first; a passer is skipped for the next owed', () => {
    // Rocha is present at Ana's Democrático, so Rocha's owed turn holds.
    const films = [demo(SAT[0], 'rocha'), { ...demo(SAT[1], 'ana'), presentIds: ['rocha'] }]
    const r = run(SAT[1], { films })
    expect(r.owed).toEqual(['rocha', 'ana'])
    expect(next(r)).toEqual({ kind: 'owed', ids: ['rocha'] })
    const passes = [pass(WEEK[2], 'rocha')]
    const r2 = run(SAT[1], { films, passes })
    expect(r2.owed).toEqual(['ana'])
    expect(next(r2, passes)).toEqual({ kind: 'owed', ids: ['ana'] })
  })

  it('same-day films run in day_order', () => {
    const r = run(SAT[0], {
      films: [
        film({ screenedOn: SAT[0], dayOrder: 2, assignedId: 'bea', presentIds: ['ana'] }),
        demo(SAT[0], 'bea'),
      ],
    })
    // The Democrático (first) made Bea owed; her normal screening (second) cleared it.
    expect(r.owed).toEqual([])
  })

  it('choosing a Cinema or Maratona trip does not clear an owed turn', () => {
    const r = run(SAT[1], {
      films: [demo(SAT[0], 'bea'), film({ screenedOn: SAT[1], kind: 'cinema', assignedId: 'bea' })],
    })
    expect(r.owed).toEqual(['bea'])
  })

  it('staff can clear an owed turn by hand (points unchanged)', () => {
    const clear = adj({
      profileId: 'bea',
      clearOwedTurn: true,
      effectiveAt: '2026-03-08T09:00:00Z',
    })
    const r = run('2026-03-08', { films: [demo(SAT[0], 'bea')], adjustments: [...START, clear] })
    expect(r.owed).toEqual([])
    expect(r.points.bea).toBe(2)
  })

  it('an adjustment applies before same-day screenings (its Lisbon date)', () => {
    // Entered on the evening of the screening day: it still applies before that screening.
    const late = adj({ profileId: 'ana', setTo: 10, effectiveAt: '2026-03-07T20:00:00Z' })
    const r = run(SAT[0], { films: [W1], adjustments: [...START, late] })
    expect(r.points.ana).toBe(0)
  })

  it('a pass for a later week does not clear an owed turn yet', () => {
    const r = run(SAT[1], { films: [W1, W2], passes: [pass(WEEK[4], 'bea')] })
    expect(r.owed).toEqual(['bea'])
  })

  it('nobody left: everyone passes', () => {
    const passes = PEOPLE.map((id) => pass(WEEK[0], id))
    expect(next(run(EPOCH, { passes }), passes)).toEqual({ kind: 'none', ids: [] })
  })
})

describe('owed turns lapse on a second miss (F8)', () => {
  const BEA_OWED = [W1, W2] // after W2 Bea (absent, turn-holder) is owed, 3 points

  it('owed person present at the next normal screening and choosing it: cleared and reset', () => {
    const r = run(SAT[2], { films: [...BEA_OWED, W3] })
    expect(r.owed).toEqual([])
    expect(r.points.bea).toBe(0)
  })

  it('owed person present at the next screening someone else chose: still owed', () => {
    const w3 = film({ screenedOn: SAT[2], assignedId: 'gui', presentIds: ['bea'] })
    const r = run(SAT[2], { films: [...BEA_OWED, w3] })
    expect(r.owed).toEqual(['bea'])
    expect(r.points.bea).toBe(4)
  })

  it('owed person absent at the next normal screening: the owed turn lapses, points kept', () => {
    const w3 = film({ screenedOn: SAT[2], assignedId: 'gui', presentIds: ['ana', 'gui'] })
    const r = run(SAT[2], { films: [...BEA_OWED, w3] })
    expect(r.owed).toEqual([])
    expect(r.points.bea).toBe(3)
  })

  it('absent at the next Democrático where they are turn-holder again: lapses, not owed again', () => {
    const w3 = film({
      screenedOn: SAT[2],
      kind: 'democratico',
      assignedId: 'gui',
      turnHolderId: 'bea',
      presentIds: ['ana', 'gui'],
    })
    const r = run(SAT[2], { films: [...BEA_OWED, w3] })
    expect(r.owed).toEqual([])
    expect(r.points.bea).toBe(3)
  })

  it('two owed people, the first absent: only the first lapses', () => {
    const w3 = film({
      screenedOn: SAT[2],
      kind: 'democratico',
      assignedId: 'gui',
      turnHolderId: 'rocha',
      presentIds: ['bea'],
    })
    // Bea first in line, Rocha second; at W4 only Rocha is there: Bea lapses.
    const w4 = film({ screenedOn: SAT[3], assignedId: 'gui', presentIds: ['gui'] })
    expect(run(SAT[2], { films: [...BEA_OWED, w3] }).owed).toEqual(['bea', 'rocha'])
    const r = run(SAT[3], { films: [...BEA_OWED, w3, w4] })
    expect(r.owed).toEqual(['rocha'])
    expect(r.standings.find((s) => s.profileId === 'rocha')?.owedSince).toBe(SAT[2])
  })

  it('no attendance marked (or only people outside the rotation): no lapse', () => {
    const unmarked = film({ screenedOn: SAT[2], assignedId: 'gui' })
    expect(run(SAT[2], { films: [...BEA_OWED, unmarked] }).owed).toEqual(['bea'])
    const outsiders = film({ screenedOn: SAT[2], assignedId: 'gui', presentIds: ['viewer'] })
    expect(run(SAT[2], { films: [...BEA_OWED, outsiders] }).owed).toEqual(['bea'])
  })

  it('no lapse on the day the turn became owed, only at a later date', () => {
    const sameDay = film({
      screenedOn: SAT[1],
      dayOrder: 2,
      assignedId: 'gui',
      presentIds: ['gui'],
    })
    const r = run(SAT[1], { films: [...BEA_OWED, sameDay] })
    expect(r.owed).toEqual(['bea'])
    const later = film({ screenedOn: SAT[2], assignedId: 'gui', presentIds: ['gui'] })
    expect(run(SAT[2], { films: [...BEA_OWED, sameDay, later] }).owed).toEqual([])
  })

  it('a staff clear dated on a screening day applies before that screening', () => {
    // Cleared that evening, yet before W3: without it Bea (present) would still be first.
    const clear = adj({
      profileId: 'bea',
      clearOwedTurn: true,
      effectiveAt: '2026-03-21T21:00:00Z',
    })
    const w3 = film({
      screenedOn: SAT[2],
      kind: 'democratico',
      assignedId: 'ana',
      turnHolderId: 'gui',
      presentIds: ['ana', 'bea'],
    })
    expect(run(SAT[2], { films: [...BEA_OWED, w3] }).owed).toEqual(['bea', 'gui'])
    const r = run(SAT[2], { films: [...BEA_OWED, w3], adjustments: [...START, clear] })
    expect(r.owed).toEqual(['gui'])
  })

  it('a pass still clears an owed turn', () => {
    const r = run(SAT[1], { films: BEA_OWED, passes: [pass(WEEK[2], 'bea')] })
    expect(r.owed).toEqual([])
    expect(r.points.bea).toBe(3)
  })
})

describe('owed turns only for rotation members (F11)', () => {
  const demo = (holder: string, order: number) =>
    film({
      screenedOn: SAT[0],
      dayOrder: order,
      kind: 'democratico',
      assignedId: 'gui',
      turnHolderId: holder,
      presentIds: ['ana'],
    })
  // Same day, so nobody lapses between them: viewer, then Bea, then Rocha.
  const OWED = [demo('viewer', 1), demo('bea', 2), demo('rocha', 3)]
  const ranks = (r: ReturnType<typeof run>) =>
    r.standings.filter((s) => s.owedRank != null).map((s) => [s.profileId, s.owedRank])

  it('a viewer (or system profile) turn-holder is never owed; owed ranks have no gaps', () => {
    const r = run(SAT[0], { films: [...OWED, demo('cinema', 4)] })
    expect(ranks(r)).toEqual([
      ['bea', 1],
      ['rocha', 2],
    ])
  })

  it('a viewer owed before a member: the member’s turn lapses at their next absence', () => {
    const w2 = film({ screenedOn: SAT[1], assignedId: 'gui', presentIds: ['gui', 'rocha'] })
    expect(run(SAT[1], { films: [...OWED, w2] }).owed).toEqual(['rocha'])
  })

  it('rejoining the rotation brings the owed turn back, as if they had stayed', () => {
    const r = run(SAT[0], { films: OWED, people: [...PEOPLE, 'viewer'] })
    expect(ranks(r)).toEqual([
      ['bea', 2],
      ['rocha', 3],
      ['viewer', 1],
    ])
  })
})

describe('adjustments around a lapse', () => {
  const BEA_OWED = [W1, W2] // Bea owed since SAT[1], 3 points
  const absent = film({ screenedOn: SAT[2], assignedId: 'gui', presentIds: ['gui'] })
  const at = (day: string, a: Partial<RotationAdjustment>) =>
    adj({ profileId: 'bea', effectiveAt: `${day}T12:00:00Z`, ...a })

  it('a correction before the lapse is kept, and a starting value after it applies', () => {
    const before = at('2026-03-20', { delta: 2 })
    const r = run(SAT[2], { films: [...BEA_OWED, absent], adjustments: [...START, before] })
    expect(r.owed).toEqual([])
    expect(r.points.bea).toBe(5)
    const after = at('2026-03-22', { setTo: 1 })
    const r2 = run('2026-03-22', {
      films: [...BEA_OWED, absent],
      adjustments: [...START, before, after],
    })
    expect(r2.owed).toEqual([])
    expect(r2.points.bea).toBe(1)
  })

  it('a staff clear before a would-be lapse: no lapse for them, the next owed keeps theirs if present', () => {
    const rochaOwed = film({
      screenedOn: SAT[2],
      kind: 'democratico',
      assignedId: 'gui',
      turnHolderId: 'rocha',
      presentIds: ['bea'],
    })
    const clear = at('2026-03-27', { clearOwedTurn: true })
    const w4 = film({ screenedOn: SAT[3], assignedId: 'gui', presentIds: ['gui', 'rocha'] })
    const r = run(SAT[3], {
      films: [...BEA_OWED, rochaOwed, w4],
      adjustments: [...START, clear],
    })
    expect(r.owed).toEqual(['rocha'])
    expect(r.standings.find((s) => s.profileId === 'rocha')?.owedSince).toBe(SAT[2])
    expect(r.points.bea).toBe(4) // 3 + 1 at rochaOwed; the clear leaves points alone
    // Rocha is first after the clear, so if he is absent too, his lapses (F8).
    const w4Absent = { ...w4, presentIds: ['gui'] }
    const films = [...BEA_OWED, rochaOwed, w4Absent]
    expect(run(SAT[3], { films, adjustments: [...START, clear] }).owed).toEqual([])
    expect(run(SAT[3], { films }).owed).toEqual(['rocha']) // without the clear Bea lapses instead
  })
})

describe('who is next among those present last time (F7)', () => {
  const rows = (points: Record<string, number>, owed: string[] = []) =>
    Object.entries(points).map(([profileId, p]) => ({
      profileId,
      points: p,
      owedRank: owed.includes(profileId) ? owed.indexOf(profileId) + 1 : null,
      owedSince: owed.includes(profileId) ? SAT[0] : null,
    }))
  const none = new Set<string>()

  it('the most points among those present, even if someone absent has more', () => {
    expect(nextUp(rows({ ana: 9, bea: 3, gui: 2 }), none, null, ['bea', 'gui'])).toEqual({
      kind: 'points',
      ids: ['bea'],
      basis: { kind: 'present', count: 2 },
    })
  })

  it('a tie among those present; people outside the rotation are not counted', () => {
    expect(nextUp(rows({ ana: 9, bea: 3, gui: 3 }), none, null, ['bea', 'gui', 'viewer'])).toEqual({
      kind: 'tie',
      ids: ['bea', 'gui'],
      basis: { kind: 'present', count: 2 },
    })
  })

  it('a present passer is skipped and not counted', () => {
    const r = nextUp(rows({ ana: 9, bea: 3, gui: 2 }), new Set(['bea']), null, ['bea', 'gui'])
    expect(r).toEqual({ kind: 'points', ids: ['gui'], basis: { kind: 'present', count: 1 } })
  })

  it('nobody in the rotation marked present: everyone, with a note', () => {
    const unmarked = { kind: 'points', ids: ['ana'], basis: { kind: 'unmarked' } }
    expect(nextUp(rows({ ana: 9, bea: 3 }), none, null, [])).toEqual(unmarked)
    expect(nextUp(rows({ ana: 9, bea: 3 }), none, null, ['viewer'])).toEqual(unmarked)
  })

  it('everyone present passes: everyone else, with a note', () => {
    const r = nextUp(rows({ ana: 9, bea: 3, gui: 2 }), new Set(['bea', 'gui']), null, [
      'bea',
      'gui',
    ])
    expect(r).toEqual({ kind: 'points', ids: ['ana'], basis: { kind: 'passed' } })
  })

  it('an owed turn and a staff decision still win over presence', () => {
    expect(nextUp(rows({ ana: 9, bea: 3 }, ['ana']), none, null, ['bea'])).toEqual({
      kind: 'owed',
      ids: ['ana'],
    })
    expect(nextUp(rows({ ana: 9, bea: 3 }), none, 'ana', ['bea'])).toEqual({
      kind: 'decided',
      ids: ['ana'],
    })
  })

  it('no screening since the epoch: everyone, no note', () => {
    expect(nextUp(rows({ ana: 9, bea: 3 }), none, null, null)).toEqual({
      kind: 'points',
      ids: ['ana'],
    })
  })
})

describe('dates', () => {
  it('the coming week moves on once this week’s screening has happened', () => {
    expect(comingWeek('2026-03-06', EPOCH, [W1])).toBe(WEEK[0])
    expect(comingWeek(SAT[0], EPOCH, [W1])).toBe(WEEK[1])
    expect(comingWeek('2026-03-08', EPOCH, [W1])).toBe(WEEK[1])
  })

  it('Lisbon dates follow DST', () => {
    expect(lisbonDate('2026-07-14T23:30:00Z')).toBe('2026-07-15') // UTC+1
    expect(lisbonDate('2026-01-14T23:30:00Z')).toBe('2026-01-14') // UTC+0
  })
})
