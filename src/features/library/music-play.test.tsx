import { act, renderHook } from '@testing-library/react-native'

import { useMusicActions } from '@/features/library/music-play'

const mockAccount = { signal: new AbortController().signal }
jest.mock('@/player', () => ({ useAccount: () => () => mockAccount, useMusic: () => ({}) }))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/session/session', () => ({ useApi: () => ({}), useSession: () => ({ can: () => true }) }))

const later = () => {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  return { promise: new Promise<void>((done, fail) => ((resolve = done), (reject = fail))), resolve, reject }
}

describe('music actions', () => {
  it('keeps the spinner and the failure for the latest press, whatever an older one does later', async () => {
    const { result } = await renderHook(() => useMusicActions())
    const [album, song] = [later(), later()]
    await act(async () => void result.current.run('album', () => album.promise))
    await act(async () => void result.current.run('song', () => song.promise))
    await act(async () => album.reject(new Error('The album lookup failed.')))
    expect(result.current.pending).toBe('song')
    expect(result.current.problem).toBeNull()
    await act(async () => song.resolve())
    expect(result.current.pending).toBeUndefined()
  })

  it('gives each press a signal that ends with the page and with the account it was made for', async () => {
    const account = new AbortController()
    mockAccount.signal = account.signal
    const { result, unmount } = await renderHook(() => useMusicActions())
    const signals: AbortSignal[] = []
    const held = later()
    await act(async () => void result.current.run('first', async (signal) => void signals.push(signal)))
    account.abort()
    expect(signals[0].aborted).toBe(true)
    mockAccount.signal = new AbortController().signal
    await act(async () => void result.current.run('second', (signal) => (signals.push(signal), held.promise)))
    expect(signals[1].aborted).toBe(false)
    await unmount()
    expect(signals[1].aborted).toBe(true)
  })
})
