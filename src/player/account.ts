import { ApiError } from '@/api/client'
import { jellyfinUser, unencryptedRefused, type JellyfinSession } from '@/api/jellyfin'

// The account's Jellyfin sign-in from Constellarr; each call gets a fresh one.
export type SignIn = (signal: AbortSignal) => Promise<JellyfinSession>

export type Account = ReturnType<typeof createAccount>
export type Hold = ReturnType<Account['hold']>

// How long a sign-in, and its first request to Jellyfin, may each take. Both answer in milliseconds nearby and well within a
// second across the internet; ten seconds also covers a slow mobile network or a server waking up, as a report's deadline
// does, and still gives the person a reason before they give up on a spinner.
export const firstAnswer = 10_000

const over = () => new ApiError('unauthorized', 'Connect to your server to play music.')

// work's answer, or a network error with message once firstAnswer has passed, whether or not work stops when its signal
// aborts, which it does then and when signal aborts.
export async function inTime<T>(work: (signal: AbortSignal) => Promise<T>, message: string, signal?: AbortSignal) {
  const asking = new AbortController()
  const stop = () => asking.abort()
  let deadline: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => (deadline = setTimeout(() => (reject(new ApiError('network', message)), stop()), firstAnswer)))
  signal?.addEventListener('abort', stop)
  try {
    return await Promise.race([work(asking.signal), late])
  } finally {
    clearTimeout(deadline)
    signal?.removeEventListener('abort', stop)
  }
}

// One person on one server, from connecting until they sign out, switch, or Jellyfin names another user under the same
// connection, which ends it too. Work captures it when it starts and stops once its signal aborts.
export function createAccount(signIn: SignIn, mayReach: (serverURL: string) => Promise<boolean>, fetcher: typeof fetch = fetch) {
  const ended = new AbortController()
  let person: string | null = null

  // A verified sign-in kept in memory while something needs it, such as a queue. A sign-in is used only once Jellyfin has
  // answered a first request under it with the user it belongs to: a redirect, a refusal, an error page or no answer means a
  // proxy's sign-in page or something else is in the way, and must never receive a stream address. A failed sign-in is
  // dropped, so the next call asks Constellarr for a new one. Its approval of an unencrypted address is its own.
  function hold(allow = mayReach) {
    let session: JellyfinSession | null = null
    let pending: Promise<JellyfinSession> | null = null
    let approved: string | null = null
    const released = new AbortController()
    const end = () => released.abort()
    ended.signal.addEventListener('abort', end)
    released.signal.addEventListener('abort', () => ended.signal.removeEventListener('abort', end))
    if (ended.signal.aborted) end()
    const check = () => {
      if (released.signal.aborted) throw over()
    }

    const renew = async () => {
      check()
      const next = await inTime(signIn, 'Constellarr did not hand over the Jellyfin sign-in within 10 seconds. Check your connection, then try again.', released.signal)
      check()
      if (next.serverURL !== approved) {
        const allowed = await allow(next.serverURL)
        check()
        if (!allowed) throw unencryptedRefused()
        approved = next.serverURL
      }
      const user = await inTime(
        (signal) => jellyfinUser(next, signal, fetcher),
        'Jellyfin did not answer within 10 seconds. Check that this phone can reach your Jellyfin server, then try again.',
        released.signal,
      ).catch((error: unknown) => {
        check()
        throw error
      })
      check()
      if (typeof user?.Id !== 'string' || !user.Id) throw new ApiError('server', 'Jellyfin did not say whose sign-in this is, so music did not start. Check the Jellyfin address set in Constellarr.')
      if (person !== null && user.Id !== person) {
        ended.abort()
        throw new ApiError('unauthorized', 'Your Jellyfin account changed, so the music stopped.')
      }
      person = user.Id
      return (session = next)
    }

    return {
      // The last verified sign-in; it stays readable after release, for the closing report of a song that began under it.
      get session() {
        return session
      },
      signedIn(fresh = false) {
        if (pending && !fresh) return pending
        const asked = renew()
        pending = asked
        asked.catch(() => pending === asked && (pending = null))
        return asked
      },
      // Gives out no sign-in from here on, and stops one under way, whose answer then changes nothing.
      release: () => released.abort(),
    }
  }

  return { signal: ended.signal, end: () => ended.abort(), hold }
}
