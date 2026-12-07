import type { AuthUser } from '@/api/auth'
import type { Connection } from '@/api/client'
import { createCredentials, type Credentials } from '@/session/credentials'

const old: Connection = { serverURL: 'http://nas:8080', token: 'ctlr_old' }
const next: Connection = { serverURL: 'http://nas:8080', token: 'ctlr_new' }
const account: AuthUser = { id: 'u1', name: 'ivan', active: true, roles: [], permissions: [], createdAt: '2026-01-01T00:00:00Z', lastLoginAt: null, jellyfinId: '', hasPassword: true }

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}
const flush = () => new Promise((resolve) => setImmediate(() => resolve(undefined)))
const answer = (status: number) => new Response(status === 200 ? JSON.stringify(account) : '{"error":"authentication required"}', { status })

let answers: ReturnType<typeof deferred<Response>>[]
const fetcher = jest.fn(() => {
  const reply = deferred<Response>()
  answers.push(reply)
  return reply.promise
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

const setUp = (save = jest.fn(async (_: Connection | null) => undefined)) => {
  const published: Credentials[] = []
  const credentials = createCredentials(save, (state) => published.push(state))
  credentials.load(old)
  return { credentials, save, current: () => published.at(-1) }
}

it('asks the server once while a check is already under way', async () => {
  const { credentials, current } = setUp()
  credentials.check()
  credentials.check()
  expect(fetcher).toHaveBeenCalledTimes(1)
  answers[0].resolve(answer(200))
  await flush()
  expect(current()?.user).toEqual(account)
})

it('ignores a revoked answer that arrives after signing out and in again', async () => {
  const { credentials, save, current } = setUp()
  credentials.check()
  await credentials.replace(null, null)
  await credentials.replace(next, account)
  answers[0].resolve(answer(401))
  await flush()
  expect(current()?.connection).toBe(next)
  expect(save.mock.calls).toEqual([[null], [next]])
})

it('finishes forgetting a revoked token before a newer sign-in is saved', async () => {
  const removal = deferred<undefined>()
  const save = jest.fn((connection: Connection | null) => (connection ? Promise.resolve(undefined) : removal.promise))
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

it('keeps the connection when the server cannot answer', async () => {
  const { credentials, save, current } = setUp()
  credentials.check()
  answers[0].resolve(answer(502))
  await flush()
  expect(save).not.toHaveBeenCalled()
  expect(current()?.connection).toBe(old)
})
