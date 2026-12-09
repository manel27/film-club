import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType, useSearchParams } from 'react-router'

/**
 * For a page that writes its own search params, a change at a time: `latest` is the search
 * last written, for the next change to merge into. React Router commits a navigation in a
 * transition, so a change can come from a render that still shows an older URL.
 *
 * `shown` is the search as the page shows it (validated). `latest` follows it on each commit
 * of an outside navigation (a link, Back, a restore) or of the newest own write, never of an
 * older own write that commits late. Own writes replace the history entry and carry a tag in
 * its state (notices and toasts read that state on mount only). `onSync` is called with the
 * search each time `latest` follows the URL.
 */
export function useOwnSearch(shown: string, onSync?: (search: string) => void) {
  const [, setParams] = useSearchParams()
  const { key, state } = useLocation()
  const type = useNavigationType()
  const latest = useRef(shown)
  const sent = useRef(0)
  const pending = useRef(false) // an own write not committed yet
  const seen = useRef(key)
  const own = (state as { own?: unknown } | null)?.own
  // An event, so a new callback each render doesn't rerun the effect (it sets state: a loop).
  const synced = useEffectEvent((search: string) => onSync?.(search))
  useLayoutEffect(() => {
    // A tag counts only on the commit that brings it: an entry keeps an older mount's tag (refresh).
    const moved = key !== seen.current
    seen.current = key
    if (moved && (type === 'POP' || own === undefined || own === sent.current)) {
      pending.current = false
    }
    // Also when only `shown` changes (data loaded) with no write pending.
    if (pending.current) return
    latest.current = shown
    synced(shown)
  }, [key, type, own, shown])
  // shortcut: a write between a Back and its commit builds on the pre-Back state; fine for one-click changes.
  const write = (search: string) => {
    latest.current = search
    pending.current = true
    setParams(search, { replace: true, state: { own: ++sent.current } })
  }
  return { latest, write }
}
