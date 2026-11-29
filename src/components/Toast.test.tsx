import { act, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Toast, TOAST_DELAY_MS, TOAST_MS } from './Toast'

function renderAt(state: unknown) {
  const router = createMemoryRouter([{ path: '/', element: <Toast /> }], {
    initialEntries: [{ pathname: '/', state }],
  })
  return render(<RouterProvider router={router} />)
}

beforeEach(() => {
  vi.useFakeTimers()
  window.history.replaceState({ usr: { toast: 'stale' }, key: 'k' }, '')
})
afterEach(() => vi.useRealTimers())

describe('Toast', () => {
  it('shows the message as a status for 5 seconds, then removes it', () => {
    renderAt({ toast: 'New film was added' })
    // The region exists first, then gets the text, so it is announced.
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    act(() => vi.advanceTimersByTime(TOAST_DELAY_MS - 1))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    act(() => vi.advanceTimersByTime(1))
    expect(screen.getByRole('status')).toHaveTextContent('New film was added')
    // Dropped from the history entry, so a reload or Back doesn't show it again.
    expect(window.history.state).toEqual({ usr: null, key: 'k' })
    act(() => vi.advanceTimersByTime(TOAST_MS - 1))
    expect(screen.getByRole('status')).toHaveTextContent('New film was added')
    act(() => vi.advanceTimersByTime(1))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('clears its timer when unmounted', () => {
    const { unmount } = renderAt({ toast: 'New film was added' })
    expect(vi.getTimerCount()).toBe(2)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([null, {}, { toast: 42 }, { toast: '' }])('renders nothing for state %j', (state) => {
    const { container } = renderAt(state)
    expect(container).toBeEmptyDOMElement()
    expect(vi.getTimerCount()).toBe(0)
    expect(window.history.state.usr).toEqual({ toast: 'stale' })
  })
})
