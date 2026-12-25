import type { JellyfinSession } from '@/api/jellyfin'
import { createAccount, otherPerson } from '@/player/account'

const session = (name: string, serverURL = 'https://jf.example', userId = 'person'): JellyfinSession => ({ serverURL, userId, accessToken: `token-${name}` })
const later = <T>() => {
  let resolve!: (value: T) => void
  return { promise: new Promise<T>((done) => (resolve = done)), resolve }
}
const yes = async () => true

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

it('keeps its sign-in when a renewal names another Jellyfin user', async () => {
  const signIn = jest.fn().mockResolvedValueOnce(session('one')).mockResolvedValueOnce(session('two', 'https://jf.example', 'someone else'))
  const hold = createAccount(signIn, yes).hold()
  await hold.signedIn()
  const renewed = hold.signedIn(true)
  expect(otherPerson(await renewed.catch((error: unknown) => error))).toBe(true)
  expect(hold.session).toEqual(session('one'))
})
