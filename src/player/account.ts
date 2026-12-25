import { ApiError } from '@/api/client'
import { unencryptedRefused, type JellyfinSession } from '@/api/jellyfin'

// The account's Jellyfin sign-in from Constellarr; each call gets a fresh one.
export type SignIn = () => Promise<JellyfinSession>

export type Account = ReturnType<typeof createAccount>
export type Hold = ReturnType<Account['hold']>

const over = () => new ApiError('unauthorized', 'Connect to your server to play music.')

// A renewal that names another Jellyfin user: the hold keeps the sign-in it had, and whoever holds it starts over.
export const otherPerson = (error: unknown) => error instanceof ApiError && (error.body as { otherPerson?: unknown } | undefined)?.otherPerson === true

// One person on one server, from connecting until they sign out or switch. Work captures it when it starts and checks signal
// after every await, so nothing begun for one person can finish with another's sign-in.
export function createAccount(signIn: SignIn, mayReach: (serverURL: string) => Promise<boolean>) {
  const ended = new AbortController()

  // A sign-in kept in memory while something needs it, such as a queue. Its approval of an unencrypted address is its own,
  // so another hold asks again.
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
      if (session && next.userId !== session.userId) throw new ApiError('unauthorized', 'Your Jellyfin account changed, so the music stopped.', 0, { otherPerson: true })
      if (next.serverURL !== approved) {
        const allowed = await allow(next.serverURL)
        check()
        if (!allowed) throw unencryptedRefused()
        approved = next.serverURL
      }
      return (session = next)
    }

    return {
      // The last sign-in; it stays readable after release, for the closing report of a song that began under it.
      get session() {
        return session
      },
      signedIn(fresh = false) {
        if (pending && !fresh) return pending
        const asked = renew()
        pending = asked
        // A failure is not kept, so the next call asks again; the caller hears about this one.
        asked.catch(() => pending === asked && (pending = null))
        return asked
      },
      // Gives out no sign-in from here on, including one still under way.
      release: () => void (released = true),
    }
  }

  return { signal: ended.signal, end: () => ended.abort(), hold }
}
