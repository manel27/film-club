import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useToday } from './useToday'

afterEach(() => vi.useRealTimers())

it('moves to the next day after midnight in Lisbon', () => {
  vi.useFakeTimers({ now: new Date('2026-12-10T23:59:30Z') })
  const { result } = renderHook(() => useToday())
  expect(result.current).toBe('2026-12-10')
  act(() => {
    vi.advanceTimersByTime(60_000)
  })
  expect(result.current).toBe('2026-12-11')
})
