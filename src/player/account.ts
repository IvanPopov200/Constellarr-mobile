import { ApiError } from '@/api/client'
import { jellyfinUser, unencryptedRefused, type JellyfinSession } from '@/api/jellyfin'

// The account's Jellyfin sign-in from Constellarr; each call gets a fresh one.
export type SignIn = () => Promise<JellyfinSession>

export type Account = ReturnType<typeof createAccount>
export type Hold = ReturnType<Account['hold']>

// How long a new sign-in's first request may take. Jellyfin answers it in milliseconds nearby and well within a second across
// the internet; ten seconds also covers a slow mobile network or a server waking up, as a report's deadline does, and still
// gives the person a reason before they give up on a spinner.
export const firstAnswer = 10_000

const over = () => new ApiError('unauthorized', 'Connect to your server to play music.')
const refusals = new Set(['network', 'redirected', 'unauthorized', 'forbidden'])

// One person on one server, from connecting until they sign out, switch, or Constellarr hands over another Jellyfin user's
// sign-in, which ends it too. Work captures it when it starts and stops once its signal aborts.
export function createAccount(signIn: SignIn, mayReach: (serverURL: string) => Promise<boolean>, fetcher: typeof fetch = fetch) {
  const ended = new AbortController()
  let person: string | null = null

  // A sign-in is used only once Jellyfin has answered a first request under it without a redirect, a refusal or a timeout:
  // a proxy's sign-in page must never receive a stream address. Any other answer is Jellyfin's own.
  async function verify(session: JellyfinSession) {
    const asking = new AbortController()
    const stop = () => asking.abort()
    const deadline = setTimeout(stop, firstAnswer)
    ended.signal.addEventListener('abort', stop)
    try {
      const user = await jellyfinUser(session, asking.signal, fetcher).catch((error: unknown) => {
        if (ended.signal.aborted) throw over()
        if (asking.signal.aborted) throw new ApiError('network', 'Jellyfin did not answer within 10 seconds. Check that this phone can reach your Jellyfin server, then try again.')
        if (error instanceof ApiError && refusals.has(error.kind)) throw error
      })
      const id = user?.Id ?? session.userId
      if (person !== null && id !== person) {
        ended.abort()
        throw new ApiError('unauthorized', 'Your Jellyfin account changed, so the music stopped.')
      }
      person = id
    } finally {
      clearTimeout(deadline)
      ended.signal.removeEventListener('abort', stop)
    }
  }

  // A verified sign-in kept in memory while something needs it, such as a queue. Its approval of an unencrypted address is its
  // own, so another hold asks again. A sign-in that fails is dropped, so the next call asks Constellarr for a new one.
  function hold(allow = mayReach) {
    let session: JellyfinSession | null = null
    let pending: Promise<JellyfinSession> | null = null
    let approved: string | null = null
    let released = false
    const check = () => {
      if (released || ended.signal.aborted) throw over()
    }

    const renew = async () => {
      check()
      const next = await signIn()
      check()
      if (next.serverURL !== approved) {
        const allowed = await allow(next.serverURL)
        check()
        if (!allowed) throw unencryptedRefused()
        approved = next.serverURL
      }
      await verify(next)
      check()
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
      // Gives out no sign-in from here on, including one still under way.
      release: () => void (released = true),
    }
  }

  return { signal: ended.signal, end: () => ended.abort(), hold }
}
