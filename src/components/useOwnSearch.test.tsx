import { useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { act, render, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useSearchParams } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { useOwnSearch } from './useOwnSearch'

const probe = {} as {
  hook: ReturnType<typeof useOwnSearch>
  setExtra: (extra: string) => void
}
const onSync = vi.fn()

function Probe() {
  const [params] = useSearchParams()
  // Stands in for the page's data: changes what is shown without a navigation.
  const [extra, setExtra] = useState('')
  const hook = useOwnSearch(params.toString() + extra, onSync)
  useLayoutEffect(() => {
    probe.hook = hook
  })
  useLayoutEffect(() => {
    probe.setExtra = setExtra
  }, [])
  return null
}

function setup(path: string | { pathname: string; search: string; state: unknown } = '/?a=0') {
  onSync.mockClear()
  const router = createMemoryRouter([{ path: '/', element: <Probe /> }], { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

// React batches the router's transitions, so an own write never commits apart from a later one
// in a page test: these navigations stand in for such commits (same tags as the hook's writes).
describe('useOwnSearch', () => {
  it('starts from the URL and follows each own write', async () => {
    const router = setup()
    expect(probe.hook.latest.current).toBe('a=0')
    await act(async () => probe.hook.write('a=1'))
    expect(router.state.location.search).toBe('?a=1')
    expect(router.state.historyAction).toBe('REPLACE')
    expect(probe.hook.latest.current).toBe('a=1')
  })

  it('ignores an older own write that commits while a newer one is pending', async () => {
    const router = setup()
    await act(async () => {
      probe.hook.write('a=1')
      probe.hook.write('a=2')
      // Write 1 commits on its own; write 2 has not yet.
      await router.navigate('/?a=1', { replace: true, state: { own: 1 } })
    })
    expect(router.state.location.search).toBe('?a=1')
    expect(probe.hook.latest.current).toBe('a=2')
    expect(onSync).not.toHaveBeenCalledWith('a=1')

    await act(() => router.navigate('/?a=2', { replace: true, state: { own: 2 } }))
    expect(probe.hook.latest.current).toBe('a=2')
    expect(onSync).toHaveBeenLastCalledWith('a=2')
  })

  it('follows an outside navigation that lands on the same search while a write is pending', async () => {
    const router = setup()
    await act(async () => {
      probe.hook.write('a=5')
      await router.navigate('/?a=0') // e.g. the nav link to the same page
    })
    expect(probe.hook.latest.current).toBe('a=0')
    expect(onSync).toHaveBeenLastCalledWith('a=0')
  })

  it('follows Back and Forward, whatever tag the entry carries', async () => {
    const router = setup()
    await act(() => router.navigate('/?a=3'))
    await act(async () => probe.hook.write('a=4'))
    await act(() => router.navigate(-1))
    expect(probe.hook.latest.current).toBe('a=0')
    await act(() => router.navigate(1))
    expect(probe.hook.latest.current).toBe('a=4')
  })

  it('ignores an own tag left on the entry by an earlier mount (a refresh)', async () => {
    const router = setup({ pathname: '/', search: '?a=0', state: { own: 1 } })
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    env.IS_REACT_ACT_ENVIRONMENT = false // so the write's transition waits
    try {
      probe.hook.write('a=1') // this mount's first write: tag 1 too
      flushSync(() => probe.setExtra('&b=1')) // data arrives before the write commits
      expect(probe.hook.latest.current).toBe('a=1')
      await waitFor(() => expect(router.state.location.search).toBe('?a=1'))
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = true
    }
  })
})
