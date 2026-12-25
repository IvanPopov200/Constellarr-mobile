import { QueryClient } from '@tanstack/react-query'

import { favouritesKey, marksKey, reading, saveFromLockScreen, setFavourite, toggleFavourite, type Marks } from '@/player/favourite-marks'

// A write Jellyfin answers when the test says so.
function writes() {
  const calls: { on: boolean; answer: (held?: boolean) => void; refuse: () => void }[] = []
  const write = jest.fn(
    (on: boolean) =>
      new Promise<boolean>((resolve, reject) => {
        calls.push({ on, answer: (held = on) => resolve(held), refuse: () => reject(new Error('Jellyfin answered 500.')) })
      }),
  )
  return { write, calls }
}

// Whose favourites a test is about, signed in until the test says otherwise.
let me: { signal: AbortSignal }
beforeEach(() => (me = { signal: new AbortController().signal }))

const setup = () => {
  // No garbage collection timers, which would keep Jest from exiting.
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  const marks = () => queries.getQueryData<Marks>(marksKey) ?? {}
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return { queries, marks, flush }
}

describe('favourite marks', () => {
  it('shows a press at once, keeps it when Jellyfin saves it, and marks the Favourites list stale', async () => {
    const { queries, marks, flush } = setup()
    queries.setQueryData(favouritesKey, [])
    reading(queries, me)([{ Id: 's1', UserData: { IsFavorite: false } }])
    const { write, calls } = writes()
    const saved = setFavourite(queries, 's1', true, write, me)
    expect(marks().s1).toBe(true)
    await flush()
    calls[0].answer()
    await saved
    expect(write.mock.calls).toEqual([[true]])
    expect(marks().s1).toBe(true)
    expect(queries.getQueryState(favouritesKey)?.isInvalidated).toBe(true)
  })

  it('puts the heart back and rejects when Jellyfin refuses', async () => {
    const { queries, marks, flush } = setup()
    reading(queries, me)([{ Id: 's1', UserData: { IsFavorite: true } }])
    const { write, calls } = writes()
    const saved = setFavourite(queries, 's1', false, write, me)
    expect(marks().s1).toBe(false)
    await flush()
    calls[0].refuse()
    await expect(saved).rejects.toThrow('Jellyfin answered 500.')
    expect(marks().s1).toBe(true)
  })

  it('settles two quick presses on the last one, sending nothing when it undoes the first', async () => {
    const { queries, marks } = setup()
    reading(queries, me)([{ Id: 's1', UserData: { IsFavorite: false } }])
    const { write } = writes()
    const first = setFavourite(queries, 's1', true, write, me)
    const second = setFavourite(queries, 's1', false, write, me)
    await Promise.all([first, second])
    expect(write).not.toHaveBeenCalled()
    expect(marks().s1).toBe(false)
  })

  it('sends a press made while a write is under way after it, and only the last press reports a refusal', async () => {
    const { queries, marks, flush } = setup()
    reading(queries, me)([{ Id: 's1', UserData: { IsFavorite: false } }])
    const { write, calls } = writes()
    const first = setFavourite(queries, 's1', true, write, me)
    await flush()
    const second = setFavourite(queries, 's1', false, write, me)
    expect(marks().s1).toBe(false)
    calls[0].refuse()
    await expect(first).resolves.toBeUndefined()
    await flush()
    // Jellyfin still holds false, so the second press has nothing to send.
    await expect(second).resolves.toBeUndefined()
    expect(write.mock.calls).toEqual([[true]])
    expect(marks().s1).toBe(false)

    const third = setFavourite(queries, 's1', true, write, me)
    await flush()
    const fourth = setFavourite(queries, 's1', false, write, me)
    calls[1].answer()
    await flush()
    calls[2].refuse()
    await expect(third).resolves.toBeUndefined()
    await expect(fourth).rejects.toThrow()
    // Jellyfin took the third press, so the heart shows it.
    expect(write.mock.calls).toEqual([[true], [true], [false]])
    expect(marks().s1).toBe(true)
  })

  it('lets no answer that was asked before a write undo it, and takes later ones', async () => {
    const { queries, marks, flush } = setup()
    const before = reading(queries, me)
    const { write, calls } = writes()
    const saved = setFavourite(queries, 's1', true, write, me)
    before([{ Id: 's1', UserData: { IsFavorite: false } }])
    expect(marks().s1).toBe(true)
    await flush()
    calls[0].answer()
    await saved
    before([{ Id: 's1', UserData: { IsFavorite: false } }])
    expect(marks().s1).toBe(true)
    // Changed in another Jellyfin app since.
    reading(queries, me)([{ Id: 's1', UserData: { IsFavorite: false } }, { Id: 'a1', UserData: { IsFavorite: true } }, { Id: 'x' }])
    expect(marks()).toEqual({ s1: false, a1: true })
  })

  it('goes back to not knowing when a heart pressed without a known state fails', async () => {
    const { queries, marks, flush } = setup()
    const { write, calls } = writes()
    const saved = setFavourite(queries, 's1', true, write, me)
    await flush()
    calls[0].refuse()
    await expect(saved).rejects.toThrow()
    expect(marks().s1).toBeUndefined()
  })

  it('reads a heart without a known state once for two quick presses, and turns it twice', async () => {
    const { queries, marks, flush } = setup()
    let answer = (_on: boolean) => {}
    const read = jest.fn(
      () =>
        new Promise<boolean>((resolve) => {
          answer = (on) => {
            reading(queries, me)([{ Id: 's1', UserData: { IsFavorite: on } }])
            resolve(on)
          }
        }),
    )
    const { write, calls } = writes()
    const first = toggleFavourite(queries, 's1', read, write, me)
    const second = toggleFavourite(queries, 's1', read, write, me)
    await flush()
    answer(true)
    await flush()
    expect(marks().s1).toBe(true)
    calls[0].answer()
    await flush()
    calls[1].answer()
    await Promise.all([first, second])
    expect(read).toHaveBeenCalledTimes(1)
    // Off, then on again, in order.
    expect(write.mock.calls).toEqual([[false], [true]])
    expect(marks().s1).toBe(true)
  })

  it('applies presses in order from the state the one before left', async () => {
    const { queries, marks, flush } = setup()
    reading(queries, me)([{ Id: 's1', UserData: { IsFavorite: false } }])
    const { write, calls } = writes()
    const read = jest.fn(async () => false)
    const presses = [toggleFavourite(queries, 's1', read, write, me), toggleFavourite(queries, 's1', read, write, me), toggleFavourite(queries, 's1', read, write, me)]
    await flush()
    expect(marks().s1).toBe(true)
    calls[0].answer()
    await Promise.all(presses)
    expect(read).not.toHaveBeenCalled()
    expect(write.mock.calls).toEqual([[true]])
  })

  it('changes nothing and says nothing once its account has ended, for a write or an answer under way', async () => {
    const { queries, marks, flush } = setup()
    const account = new AbortController()
    const owner = { signal: account.signal }
    const heard = reading(queries, owner)
    const { write, calls } = writes()
    const saved = setFavourite(queries, 's1', true, write, owner)
    expect(marks().s1).toBe(true)
    await flush()
    account.abort()
    queries.setQueryData(marksKey, { s1: false })
    calls[0].refuse()
    await expect(saved).resolves.toBeUndefined()
    heard([{ Id: 's2', UserData: { IsFavorite: true } }])
    await expect(setFavourite(queries, 's1', true, write, owner)).resolves.toBeUndefined()
    expect(write).toHaveBeenCalledTimes(1)
    expect(marks()).toEqual({ s1: false })
  })

  it('saves a lock screen press with the sign-in it was made under, telling a refusal but not an ended account', async () => {
    const { queries } = setup()
    const fetcher = jest.fn(async (_url: string, _init?: RequestInit) => new Response('', { status: 500 }))
    globalThis.fetch = fetcher as unknown as typeof fetch
    const session = { serverURL: 'https://jf.example', userId: 'u1', accessToken: 'held' }
    const account = new AbortController()
    await expect(saveFromLockScreen(queries, { signal: account.signal }, session, 's1', true)).resolves.toBe('Jellyfin answered 500.')
    expect(fetcher.mock.calls[0][1]?.signal).toBe(account.signal)
    account.abort()
    await expect(saveFromLockScreen(queries, { signal: account.signal }, session, 's1', false)).resolves.toBeUndefined()
  })

  it('starts every heart and list over when an account that read or wrote ends', async () => {
    const { queries, marks, flush } = setup()
    const account = new AbortController()
    queries.setQueryData(favouritesKey, [{ Id: 's1' }])
    queries.setQueryData(['playback', 'favourites', 'items', 's1'], true)
    reading(queries, { signal: account.signal })([{ Id: 's1', UserData: { IsFavorite: true } }])
    expect(marks()).toEqual({ s1: true })
    account.abort()
    await flush()
    expect(queries.getQueryData(marksKey)).toBeUndefined()
    expect(queries.getQueryData(favouritesKey)).toBeUndefined()
    expect(queries.getQueryData(['playback', 'favourites', 'items', 's1'])).toBeUndefined()
  })
})
