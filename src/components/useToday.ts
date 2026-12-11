import { useEffect, useState } from 'react'
import { lisbonDate } from '../rotation/rotation'

/** Today's Lisbon date, refreshed each minute and when the tab becomes visible, so a page left open past midnight updates. */
export function useToday() {
  const [today, setToday] = useState(lisbonDate)
  useEffect(() => {
    const tick = () => setToday(lisbonDate())
    const id = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  return today
}
