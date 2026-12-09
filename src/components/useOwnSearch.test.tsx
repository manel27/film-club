import { useLayoutEffect } from 'react'
import { act, render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useSearchParams } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { useOwnSearch } from './useOwnSearch'

const probe = {} as { hook: ReturnType<typeof useOwnSearch> }
const onSync = vi.fn()

function Probe() {
  const [params] = useSearchParams()
  const hook = useOwnSearch(params.toString(), onSync)
  useLayoutEffect(() => {
    probe.hook = hook
  })
  return null
}

function setup(path = '/?a=0') {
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
})
