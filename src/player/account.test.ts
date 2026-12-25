import type { JellyfinSession } from '@/api/jellyfin'
import { createAccount as create, firstAnswer } from '@/player/account'

const session = (name: string, serverURL = 'https://jf.example', userId = 'person'): JellyfinSession => ({ serverURL, userId, accessToken: `token-${name}` })
const later = <T>() => {
  let resolve!: (value: T) => void
  return { promise: new Promise<T>((done) => (resolve = done)), resolve }
}
const yes = async () => true
// Jellyfin as each test needs it: by default it answers a sign-in's first request with the user the session names.
let answer = (url: string, init?: RequestInit): Promise<Response> | Response => {
  const token = /Token="([^"]+)"/.exec(String((init?.headers as Record<string, string>).Authorization))?.[1]
  return new Response(JSON.stringify({ Id: token?.startsWith('token-') ? 'person' : 'nobody' }))
}
const fetcher = jest.fn((url: string, init?: RequestInit) => Promise.resolve(answer(url, init)))
const standard = answer
afterEach(() => {
  answer = standard
  jest.useRealTimers()
})
const createAccount = (signIn: Parameters<typeof create>[0], mayReach: Parameters<typeof create>[1]) => create(signIn, mayReach, fetcher as unknown as typeof fetch)

it('asks for a sign-in once while held, and again when a fresh one is wanted', async () => {
  const signIn = jest.fn().mockResolvedValueOnce(session('one')).mockResolvedValueOnce(session('two'))
  const hold = createAccount(signIn, yes).hold()
  await expect(Promise.all([hold.signedIn(), hold.signedIn()])).resolves.toEqual([session('one'), session('one')])
  expect(signIn).toHaveBeenCalledTimes(1)
  await expect(hold.signedIn(true)).resolves.toEqual(session('two'))
  expect(hold.session).toEqual(session('two'))
})

it('asks again after a failure', async () => {
  const signIn = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(session('one'))
  const hold = createAccount(signIn, yes).hold()
  await expect(hold.signedIn()).rejects.toThrow('offline')
  await expect(hold.signedIn()).resolves.toEqual(session('one'))
})

it.each(['end', 'release'] as const)('gives out no sign-in that arrives after %s', async (how) => {
  const answer = later<JellyfinSession>()
  const account = createAccount(() => answer.promise, yes)
  const hold = account.hold()
  const asked = hold.signedIn()
  if (how === 'end') account.end()
  else hold.release()
  answer.resolve(session('late'))
  await expect(asked).rejects.toMatchObject({ kind: 'unauthorized' })
  expect(hold.session).toBeNull()
  await expect(hold.signedIn()).rejects.toMatchObject({ kind: 'unauthorized' })
})

it('keeps an approval of an unencrypted address to the hold that asked for it', async () => {
  const answers = [later<boolean>(), later<boolean>()]
  const mayReach = jest.fn().mockReturnValueOnce(answers[0].promise).mockReturnValueOnce(answers[1].promise)
  const address = 'http://203.0.113.5:8096'
  const first = createAccount(async () => session('first', address), mayReach)
  const asked = first.hold().signedIn()
  await new Promise(process.nextTick)
  first.end()
  const second = createAccount(async () => session('second', address), mayReach).hold()
  answers[0].resolve(true)
  await expect(asked).rejects.toMatchObject({ kind: 'unauthorized' })
  const waiting = second.signedIn()
  answers[1].resolve(false)
  await expect(waiting).rejects.toThrow('unencrypted')
  expect(mayReach).toHaveBeenCalledTimes(2)
  expect(second.session).toBeNull()
})

it('asks about an address once, and again only when it changes', async () => {
  const mayReach = jest.fn(yes)
  const signIn = jest.fn().mockResolvedValueOnce(session('a')).mockResolvedValueOnce(session('b')).mockResolvedValueOnce(session('c', 'https://other.example'))
  const hold = createAccount(signIn, mayReach).hold()
  await hold.signedIn()
  await hold.signedIn(true)
  expect(mayReach).toHaveBeenCalledTimes(1)
  await hold.signedIn(true)
  expect(mayReach.mock.calls).toEqual([['https://jf.example'], ['https://other.example']])
})

it('keeps the last sign-in readable after release, for a closing report', async () => {
  const hold = createAccount(async () => session('one'), yes).hold()
  await hold.signedIn()
  hold.release()
  expect(hold.session).toEqual(session('one'))
})

it('gives out a sign-in only once Jellyfin answered under it, and drops one it refused, so the next call asks again', async () => {
  const signIn = jest.fn().mockResolvedValueOnce(session('bad')).mockResolvedValueOnce(session('good'))
  answer = (url, init) => (String((init?.headers as Record<string, string>).Authorization).includes('token-bad') ? new Response(null, { status: 401 }) : standard(url, init))
  const hold = createAccount(signIn, yes).hold()
  await expect(hold.signedIn()).rejects.toMatchObject({ kind: 'unauthorized' })
  expect(hold.session).toBeNull()
  await expect(hold.signedIn()).resolves.toEqual(session('good'))
  expect(signIn).toHaveBeenCalledTimes(2)
})

it('refuses a sign-in whose first request is redirected, as a sign-in page in front of Jellyfin does', async () => {
  answer = () => new Response(null, { status: 302, headers: { Location: 'https://login.example/' } })
  await expect(createAccount(async () => session('one'), yes).hold().signedIn()).rejects.toMatchObject({ kind: 'redirected' })
})

it.each([
  ['a refusal', () => new Response(null, { status: 403 })],
  ['a server error', () => new Response(null, { status: 502 })],
  ['a page', () => new Response('<html>Sign in</html>', { status: 200 })],
  ['no user', () => new Response('{}', { status: 200 })],
])('takes %s for no answer, so the sign-in is not used', async (_name, page) => {
  answer = page
  await expect(createAccount(async () => session('one'), yes).hold().signedIn()).rejects.toBeInstanceOf(Error)
})

it('gives up with a reason when Constellarr or Jellyfin does not answer in time', async () => {
  jest.useFakeTimers()
  answer = (_url, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
  const jellyfin = createAccount(async () => session('two'), yes).hold().signedIn().catch((error: unknown) => error)
  const constellarr = createAccount((signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))), yes).hold().signedIn().catch((error: unknown) => error)
  await jest.advanceTimersByTimeAsync(firstAnswer)
  expect(await jellyfin).toMatchObject({ kind: 'network', message: expect.stringContaining('Jellyfin did not answer') })
  expect(await constellarr).toMatchObject({ kind: 'network', message: expect.stringContaining('Constellarr did not hand over') })
})

it('lets a hold released while its first answer is out change nothing when the answer comes', async () => {
  let reply!: (response: Response) => void
  answer = () => new Promise((resolve) => (reply = resolve))
  const account = createAccount(async () => session('one'), yes)
  const first = account.hold()
  const asked = first.signedIn().catch((error: unknown) => error)
  await new Promise(process.nextTick)
  first.release()
  reply(new Response(JSON.stringify({ Id: 'someone else' })))
  await asked
  answer = standard
  expect(account.signal.aborted).toBe(false)
  await expect(account.hold().signedIn()).resolves.toEqual(session('one'))
})

it('ends itself, keeping the old sign-in, when Jellyfin names another person', async () => {
  const signIn = jest.fn().mockResolvedValueOnce(session('one')).mockResolvedValueOnce(session('other', 'https://jf.example', 'someone else'))
  answer = (url, init) => (String((init?.headers as Record<string, string>).Authorization).includes('token-other') ? new Response(JSON.stringify({ Id: 'someone else' })) : standard(url, init))
  const account = createAccount(signIn, yes)
  const hold = account.hold()
  await hold.signedIn()
  await expect(hold.signedIn(true)).rejects.toMatchObject({ message: expect.stringContaining('account changed') })
  expect(account.signal.aborted).toBe(true)
  expect(hold.session).toEqual(session('one'))
})
