import { waitFor } from '@testing-library/react-native'

import type { AuthUser } from '@/api/auth'
import { createClient } from '@/api/client'
import { createCredentials, UndoFailed, type Credentials } from '@/session/credentials'
import { signOut } from '@/session/sign-out'
import type { Saved } from '@/session/storage'

const old: Saved = { serverURL: 'http://nas:8080', token: 'ctlr_old', minted: true }
const next: Saved = { serverURL: 'http://nas:8080', token: 'ctlr_new', minted: true }
const account: AuthUser = { id: 'u1', name: 'ivan', active: true, roles: [], permissions: [], createdAt: '2026-01-01T00:00:00Z', lastLoginAt: null, jellyfinId: '', hasPassword: true }

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}
const flush = () => new Promise((resolve) => setImmediate(() => resolve(undefined)))
const answer = (status: number) => new Response(status === 200 ? JSON.stringify(account) : '{"error":"authentication required"}', { status })

// Each request waits for the test to answer it, and fails as fetch does when its signal aborts.
let answers: ReturnType<typeof deferred<Response>>[]
const fetcher = jest.fn((_: string, init?: RequestInit) => {
  const reply = deferred<Response>()
  answers.push(reply)
  return new Promise<Response>((resolve, reject) => {
    reply.promise.then(resolve)
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  })
})
const realFetch = globalThis.fetch

beforeEach(() => {
  answers = []
  fetcher.mockClear()
  globalThis.fetch = fetcher as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
})

const setUp = (save = jest.fn(async (_: Saved | null) => undefined)) => {
  const published: Credentials[] = []
  const credentials = createCredentials(save, (state) => published.push(state), 1)
  credentials.load(old)
  return { credentials, save, current: () => published.at(-1) }
}

it('asks once more after a check under way when another reason to ask arrives during it, however many arrive', async () => {
  const { credentials, current } = setUp()
  credentials.check()
  credentials.check()
  credentials.check()
  expect(fetcher).toHaveBeenCalledTimes(1)
  answers[0].resolve(answer(200))
  await flush()
  expect(fetcher).toHaveBeenCalledTimes(2)
  const lost = { ...account, permissions: [] }
  answers[1].resolve(new Response(JSON.stringify(lost), { status: 200 }))
  await flush()
  expect(current()?.user).toEqual(lost)
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('asks nothing more after a check that finds the token revoked', async () => {
  const { credentials, current } = setUp()
  credentials.check()
  credentials.check()
  answers[0].resolve(answer(401))
  await flush()
  expect(current()?.connection).toBeNull()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('ignores a revoked answer that arrives after signing out and in again', async () => {
  const { credentials, save, current } = setUp()
  credentials.check()
  await credentials.forget(old)
  await credentials.replace(next, account)
  answers[0].resolve(answer(401))
  await flush()
  expect(current()?.connection).toBe(next)
  expect(save.mock.calls).toEqual([[null], [next]])
})

it('finishes forgetting a revoked token before a newer sign-in is saved', async () => {
  const removal = deferred<undefined>()
  const save = jest.fn((connection: Saved | null) => (connection ? Promise.resolve(undefined) : removal.promise))
  const { credentials, current } = setUp(save)
  credentials.check()
  answers[0].resolve(answer(401))
  await flush()
  const signIn = credentials.replace(next, account)
  await flush()
  expect(save.mock.calls).toEqual([[null]])
  removal.resolve(undefined)
  await signIn
  expect(save.mock.calls).toEqual([[null], [next]])
  expect(current()?.connection).toBe(next)
})

it('keeps the connection when the server cannot answer, says so, and asks again on request', async () => {
  const { credentials, save, current } = setUp()
  credentials.check()
  answers[0].resolve(answer(502))
  await flush()
  expect(save).not.toHaveBeenCalled()
  expect(current()).toMatchObject({ connection: old, user: null, unreachable: true })
  credentials.check()
  expect(current()).toMatchObject({ user: null, unreachable: false })
  answers[1].resolve(answer(200))
  await flush()
  expect(current()).toMatchObject({ user: account, unreachable: false })
})

it('drops the connection at once while the keystore is still deleting it', () => {
  const save = jest.fn((_: Saved | null) => new Promise<undefined>(() => undefined))
  const { credentials, current } = setUp(save)
  void credentials.forget(old)
  expect(current()).toMatchObject({ connection: null, client: null, user: null })
})

it('clears memory even when the keystore refuses to delete, tries again, and says the deletion did not last', async () => {
  const save = jest.fn(async (_: Saved | null) => Promise.reject(new Error('keystore locked')))
  const { credentials, current } = setUp(save)
  await expect(credentials.forget(old)).resolves.toBe(false)
  expect(current()?.connection).toBeNull()
  expect(save).toHaveBeenCalledTimes(3)
})

it('forgets the connection for the next launch once a retried deletion succeeds', async () => {
  let stored: Saved | null = old
  const save = jest.fn().mockRejectedValueOnce(new Error('keystore busy')).mockImplementation(async (connection: Saved | null) => void (stored = connection))
  const { credentials } = setUp(save)
  await expect(credentials.forget(old)).resolves.toBe(true)
  expect(stored).toBeNull()
})

it('lets a late sign-out of a revoked session leave the newer connection alone', async () => {
  const { credentials, save, current } = setUp()
  credentials.check()
  answers[0].resolve(answer(401))
  await flush()
  await credentials.replace(next, account)
  await credentials.forget(old)
  expect(save.mock.calls).toEqual([[null], [next]])
  expect(current()?.connection).toBe(next)
})

it('keeps a newer sign-in in the keystore when the old session is forgotten while it saves', async () => {
  const saving = deferred<undefined>()
  const save = jest.fn((connection: Saved | null) => (connection ? saving.promise : Promise.resolve(undefined)))
  const { credentials, current } = setUp(save)
  const signIn = credentials.replace(next, account)
  const signOut = credentials.forget(old)
  saving.resolve(undefined)
  await Promise.all([signIn, signOut])
  expect(save.mock.calls).toEqual([[next]])
  expect(current()?.connection).toBe(next)
})

it('never lets a sign-out that finishes late erase a newer sign-in', async () => {
  const { credentials, save, current } = setUp()
  credentials.check()
  const leaving = signOut(old, createClient(old), credentials.forget)
  answers[0].resolve(answer(401))
  await flush()
  await credentials.replace(next, account)
  // Revoking waits a moment for the last playback report.
  await waitFor(() => expect(answers).toHaveLength(2))
  answers[1].resolve(new Response(null, { status: 204 }))
  await expect(leaving).resolves.toEqual({ token: 'revoked', forgotten: true })
  await flush()
  expect(save.mock.calls).toEqual([[null], [next]])
  expect(current()?.connection).toBe(next)
})

it('leaves the phone signed out when a sign-in is cancelled while the keystore saves it', async () => {
  const saving = deferred<undefined>()
  const save = jest.fn((connection: Saved | null) => (connection ? saving.promise : Promise.resolve(undefined)))
  const { credentials, current } = setUp(save)
  await credentials.forget(old)
  const controller = new AbortController()
  const signIn = credentials.replace(next, account, controller.signal)
  await flush()
  controller.abort()
  saving.resolve(undefined)
  await signIn
  expect(save.mock.calls).toEqual([[null], [next], [null]])
  expect(current()?.connection).toBeNull()
})

it('tries again to undo a cancelled sign-in the keystore saved, and says so when it keeps refusing', async () => {
  for (const [refusals, outcome] of [[1, undefined], [3, UndoFailed]] as const) {
    let stored: Saved | null = null
    let refused = 0
    const saving = deferred<undefined>()
    const save = jest.fn(async (connection: Saved | null) => {
      if (connection) return saving.promise.then(() => void (stored = connection))
      if (refused++ < refusals) throw new Error('keystore busy')
      stored = connection
    })
    const { credentials, current } = setUp(save)
    await credentials.forget(old)
    refused = 0
    const controller = new AbortController()
    const signIn = credentials.replace(next, account, controller.signal)
    await flush()
    controller.abort()
    saving.resolve(undefined)
    if (outcome) await expect(signIn).rejects.toBeInstanceOf(outcome)
    else await expect(signIn).resolves.toBeUndefined()
    expect(stored).toBe(outcome ? next : null)
    expect(current()?.connection).toBeNull()
  }
})

describe('a check that never answers', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('gives up after its deadline, says the server is unreachable, and lets the next check ask again', async () => {
    const { credentials, current } = setUp()
    credentials.check()
    await jest.advanceTimersByTimeAsync(14_999)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(current()).toMatchObject({ connection: old, unreachable: true })
    credentials.check()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('is cancelled when its connection is replaced', async () => {
    const { credentials, current } = setUp()
    credentials.check()
    await credentials.replace(next, account)
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
    await jest.advanceTimersByTimeAsync(0)
    expect(current()).toMatchObject({ connection: next, user: account, unreachable: false })
    credentials.check()
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
