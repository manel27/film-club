import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useHref, useSearchParams } from 'react-router'
import { useNotice } from '../components/useNotice'
import { useAuth } from '../auth/authContext'
import { tipsOff } from '../components/tipsOff'
import { Dot, FilmRow, NextFilmCard, PosterTile, ViewToggle } from '../components/FilmViews'
import NextUpCard from '../components/NextUp'
import { fetchFilmsData, type FilmsData } from '../films/api'
import {
  cleanQuery,
  filterFilms,
  KIND_LABELS,
  KINDS,
  MAX_QUERY,
  nextFilm,
  readParams,
  sortFilms,
  SORTS,
  toParams,
  validFilters,
  type FilmItem,
  type FilmKind,
  type Filters,
  type PageState,
  type Person,
  type Sort,
} from '../films/films'
import { lisbonDate } from '../rotation/rotation'

const STORAGE_KEY = 'film-club-films'

function readSaved(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function save(value: string) {
  try {
    localStorage.setItem(STORAGE_KEY, value)
  } catch {
    // Private mode etc.: the URL still holds the state.
  }
}

/**
 * The films page (#/): the next film (or the rotation's "Next up"), then every film
 * with filters, sorts and three views (list, poster list, poster grid), one flat list.
 */
export default function FilmsPage() {
  const { profile } = useAuth()
  const profileId = profile?.id
  const canScore = !!profile && profile.role !== 'viewer'
  const isStaff = profile?.role === 'admin' || profile?.role === 'moderator'
  const [data, setData] = useState<FilmsData | null>(null)
  // Stable between renders, so the memoised rows only re-render when their film changes.
  const people = useMemo(() => new Map(data?.people.map((p) => [p.id, p])), [data])
  const peopleHref = useHref('/people')
  const filmsHref = useHref('/films')
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // E.g. "Deleted …" after deleting a film. Kept in state: restoring the saved view replaces the URL and its state.
  const [notice, noticeRef] = useNotice<HTMLParagraphElement>()

  useEffect(() => {
    if (!profileId) return
    let current = true
    fetchFilmsData(profileId).then(
      (d) => current && setData(d),
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [profileId, attempt])

  // View, sort, filters and the title search live in the URL; the last choice
  // (but not the search) is also kept in localStorage and restored whenever the
  // page is reached without one (but not when the visitor's own change empties
  // the URL). Only known keys and values are restored.
  const [params, setParams] = useSearchParams()
  const search = params.toString()
  const ownChange = useRef(false)
  useEffect(() => {
    const saved = toParams(readParams(withoutQuery(readSaved()))).toString()
    if (!search && !ownChange.current && saved) setParams(saved, { replace: true })
    else save(withoutQuery(search).toString())
    ownChange.current = false
  }, [search, setParams])

  // Options come from the films themselves; values matching none are dropped.
  const options = data && {
    present: data.people.filter((p) => !p.isSystem).sort(byName),
    genres: unique(data.films.flatMap((f) => f.genres)),
    assigned: data.people.filter((p) => data.films.some((f) => f.assignedId === p.id)).sort(byName),
    years: unique(data.films.map((f) => f.screenedOn.slice(0, 4))).reverse(),
  }
  const state = readParams(params)
  if (options) {
    state.filters = validFilters(state.filters, {
      present: new Set(options.present.map((p) => p.id)),
      genres: new Set(options.genres),
      assigned: new Set(options.assigned.map((p) => p.id)),
      years: new Set(options.years),
      canScore,
    })
  }
  const { view, sort, filters } = state

  // The state last written. React Router commits a navigation in a transition, so a change
  // (the next keystroke) can come from a render that still shows the old URL: it merges into
  // this, not into that render's state. Synced to the URL on each commit (Back, a restore).
  const shown = toParams(state).toString()
  const latest = useRef(shown)
  useLayoutEffect(() => {
    latest.current = shown
  }, [shown])
  const change = (next: Partial<Omit<PageState, 'filters'>> & { filters?: Partial<Filters> }) => {
    const base = readParams(new URLSearchParams(latest.current))
    const nextSearch = toParams({
      ...base,
      ...next,
      filters: { ...base.filters, ...next.filters },
    }).toString()
    if (nextSearch === latest.current && nextSearch === search) return
    latest.current = nextSearch
    ownChange.current = true
    setParams(nextSearch, { replace: true })
  }
  const setFilter = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    change({ filters: { [key]: value } })
  // The search box keeps what is typed: the URL commits a keystroke or more behind (see
  // above). A new search from the URL (Back, a link) replaces it.
  const [typed, setTyped] = useState(filters.q)
  const [urlQ, setUrlQ] = useState(filters.q)
  if (urlQ !== filters.q) {
    setUrlQ(filters.q)
    setTyped(filters.q)
  }
  const searchBox = useRef<HTMLInputElement>(null)
  const clearFilters = () => {
    change({ filters: readParams(new URLSearchParams()).filters })
    setTyped('') // the URL's search may not have caught up with the box yet
    searchBox.current?.focus() // the button goes away
  }

  if (failed) {
    return (
      <main className="page">
        <h1>Films</h1>
        <p role="alert" className="form-error">
          Couldn't load the films. Check your connection.
        </p>
        <button
          type="button"
          className="button"
          onClick={() => {
            setFailed(false)
            setAttempt((n) => n + 1)
          }}
        >
          Try again
        </button>
      </main>
    )
  }

  // ~300 films: cheap enough to recompute on every render.
  const films = data ? sortFilms(filterFilms(data.films, filters, data.scored), sort) : []
  const count = films.length
  const today = lisbonDate()
  const upcoming = data && nextFilm(data.films, today)
  // In the grid, a release-year sort shows each film's year (date, chooser and average are in its details).
  const note = (f: FilmItem) => (sort.startsWith('year') ? (f.releaseYear ?? '–') : undefined)
  const { present, genre, assigned, kind, year, unscored, q } = filters
  const hasFilters =
    present.length > 0 || !!(genre || assigned || kind || year || unscored || q.trim())
  const clearButton = (
    <button type="button" className="button button-secondary button-small" onClick={clearFilters}>
      Clear filters
    </button>
  )

  return (
    <main className="page films-page">
      <div className="films-head">
        <h1>Films</h1>
        {isStaff && (
          <Link to="/films/new" className="button button-small">
            Add film
          </Link>
        )}
        <ViewToggle
          views={['list', 'posters', 'grid']}
          value={view}
          onChange={(v) => change({ view: v })}
        />
      </div>
      {notice && (
        <p ref={noticeRef} role="status" className="form-notice" tabIndex={-1}>
          {notice}
        </p>
      )}
      {data &&
        (upcoming ? (
          <NextFilmCard film={upcoming} people={people} today={today} />
        ) : (
          <NextUpCard people={data.people} />
        ))}

      {!data || !options ? (
        <p role="status" className="muted">
          Loading films…
        </p>
      ) : (
        <>
          <form className="film-filters" aria-label="Filters" onSubmit={(e) => e.preventDefault()}>
            <label className="field">
              Search titles
              <input
                ref={searchBox}
                type="search"
                value={typed}
                maxLength={MAX_QUERY}
                onChange={(e) => {
                  setTyped(e.target.value)
                  setFilter('q', cleanQuery(e.target.value))
                }}
              />
            </label>
            <label className="field">
              Sort
              <select value={sort} onChange={(e) => change({ sort: e.target.value as Sort })}>
                {Object.entries(SORTS).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
            <PresentFilter
              people={options.present}
              selected={present}
              mode={filters.presentMode}
              onChange={(ids) => setFilter('present', ids)}
              onModeChange={(m) => setFilter('presentMode', m)}
            />
            <SelectFilter
              label="Genre"
              value={genre}
              onChange={(v) => setFilter('genre', v)}
              options={options.genres.map((g) => [g, g])}
            />
            <SelectFilter
              label="Chosen by"
              value={assigned}
              onChange={(v) => setFilter('assigned', v)}
              options={options.assigned.map((p) => [p.id, p.name])}
            />
            <SelectFilter
              label="Kind"
              value={kind}
              onChange={(v) => setFilter('kind', v as FilmKind | '')}
              options={KINDS.map((k) => [k, KIND_LABELS[k] ?? 'Normal'])}
            />
            <SelectFilter
              label="Year shown"
              value={year}
              onChange={(v) => setFilter('year', v)}
              options={options.years.map((y) => [y, y])}
            />
            {canScore && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={unscored}
                  onChange={(e) => setFilter('unscored', e.target.checked)}
                />
                I haven't scored
              </label>
            )}
            {hasFilters && clearButton}
          </form>

          <p className="muted films-count" aria-live="polite">
            {count === 1 ? '1 film' : `${count} films`}
          </p>

          {count === 0 &&
            (data.films.length === 0 ? (
              <p>No films yet.</p>
            ) : (
              <div className="films-empty">
                <p>No films match these filters.</p>
                {clearButton}
              </div>
            ))}

          {count > 0 &&
            (view === 'grid' ? (
              <ul className="poster-grid poster-grid-flat">
                {films.map((f) => (
                  <PosterTile key={f.id} film={f} people={people} note={note(f)} />
                ))}
              </ul>
            ) : (
              <ul ref={tipsOff} className="film-list">
                {films.map((f) => (
                  <FilmRow
                    key={f.id}
                    film={f}
                    people={people}
                    peopleHref={peopleHref}
                    filmsHref={filmsHref}
                    poster={view === 'posters'}
                  />
                ))}
              </ul>
            ))}
        </>
      )}
    </main>
  )
}

const byName = (a: Person, b: Person) => a.name.localeCompare(b.name)

/** Search params without the title search, which is never remembered. */
function withoutQuery(search: string) {
  const p = new URLSearchParams(search)
  p.delete('q')
  return p
}

const unique = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b))

function SelectFilter(props: {
  label: string
  value: string
  onChange: (value: string) => void
  options: [string, string][]
}) {
  return (
    <label className="field">
      {props.label}
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        <option value="">Any</option>
        {props.options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
}

function PresentFilter(props: {
  people: Person[]
  selected: string[]
  mode: 'any' | 'all'
  onChange: (ids: string[]) => void
  onModeChange: (mode: 'any' | 'all') => void
}) {
  const ref = useRef<HTMLDetailsElement>(null)
  // Layout effect: the listener must exist as soon as the filter is on screen. A passive
  // effect can still be pending then, so an early outside click was missed (flaky test).
  useLayoutEffect(() => {
    const close = (e: PointerEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])
  return (
    <details
      ref={ref}
      className="present-filter"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !ref.current?.open) return
        ref.current.open = false
        ref.current.querySelector('summary')?.focus()
      }}
    >
      <summary>Present{props.selected.length > 0 && ` (${props.selected.length})`}</summary>
      <fieldset>
        <legend>Present at the screening</legend>
        <div className="present-mode">
          {(['any', 'all'] as const).map((m) => (
            <label key={m} className="check">
              <input
                type="radio"
                name="presentMode"
                checked={props.mode === m}
                onChange={() => props.onModeChange(m)}
              />
              {m === 'any' ? 'Any of them' : 'All of them'}
            </label>
          ))}
        </div>
        {props.people.map((p) => (
          <label key={p.id} className="check">
            <input
              type="checkbox"
              checked={props.selected.includes(p.id)}
              onChange={(e) =>
                props.onChange(
                  e.target.checked
                    ? [...props.selected, p.id]
                    : props.selected.filter((id) => id !== p.id),
                )
              }
            />
            <Dot person={p} />
            {p.name}
          </label>
        ))}
      </fieldset>
    </details>
  )
}
