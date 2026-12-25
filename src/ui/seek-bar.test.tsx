import { act, renderHook } from '@testing-library/react-native'

import { useSeekTarget } from '@/ui/seek-bar'

const render = (position: number) => renderHook(({ at }: { at: number }) => useSeekTarget(at), { initialProps: { at: position } })

describe('useSeekTarget', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('shows the engine’s position while nothing was sought', async () => {
    const { result, rerender } = await render(10)
    expect(result.current[0]).toBe(10)
    await rerender({ at: 11 })
    expect(result.current[0]).toBe(11)
  })

  it('holds the target through reports from before the seek, then follows the engine once it is near', async () => {
    const { result, rerender } = await render(10)
    await act(() => result.current[1](120))
    expect(result.current[0]).toBe(120)
    await rerender({ at: 11 })
    expect(result.current[0]).toBe(120)
    await rerender({ at: 119.6 })
    expect(result.current[0]).toBe(119.6)
    // Caught up: a later report far from the target is the engine moving on, not a stale one.
    await rerender({ at: 30 })
    expect(result.current[0]).toBe(30)
  })

  it('holds a seek backwards too', async () => {
    const { result, rerender } = await render(200)
    await act(() => result.current[1](5))
    await rerender({ at: 201 })
    expect(result.current[0]).toBe(5)
  })

  it('lets go of a target the engine never reaches', async () => {
    const { result, rerender } = await render(10)
    await act(() => result.current[1](120))
    await act(() => jest.advanceTimersByTime(2900))
    await rerender({ at: 12 })
    expect(result.current[0]).toBe(120)
    await act(() => jest.advanceTimersByTime(200))
    expect(result.current[0]).toBe(12)
  })
})
