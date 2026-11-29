import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'

export const TOAST_MS = 5000
// VoiceOver can miss a region filled straight after it is inserted.
export const TOAST_DELAY_MS = 100

/**
 * A short message passed in navigation state as `toast` (e.g. "New film was added"), shown in
 * the bottom-right corner for 5 seconds. A status region, so it is announced without moving
 * focus. Dropped from the history entry like useNotice, so a reload or Back doesn't show it again.
 */
export function Toast() {
  const { state } = useLocation()
  const [text] = useState(() => {
    const toast = (state as { toast?: unknown } | null)?.toast
    return typeof toast === 'string' ? toast : ''
  })
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!text) return
    window.history.replaceState({ ...window.history.state, usr: null }, '')
    // Filled after mount so screen readers announce the change in the (already present) region.
    const show = setTimeout(() => setShown(true), TOAST_DELAY_MS)
    const hide = setTimeout(() => setShown(false), TOAST_DELAY_MS + TOAST_MS)
    return () => {
      clearTimeout(show)
      clearTimeout(hide)
    }
  }, [text])
  if (!text) return null
  return (
    <div role="status" className="toast-region">
      {shown && <p className="toast">{text}</p>}
    </div>
  )
}
