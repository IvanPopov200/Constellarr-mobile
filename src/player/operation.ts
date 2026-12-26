import { unencryptedRefused, type JellyfinSession } from '@/api/jellyfin'
import type { Account } from '@/player/account'
import { maySendSecret } from '@/session/consent'
import { sendsInTheClear } from '@/session/setup'

// One operation's sign-in: the queue's while music is queued, so the person is not asked again, otherwise the account's own,
// which is let go when the operation ends. Unprompted it gives up (null) wherever the person would be asked something, the
// "Not encrypted" warning or the password step; prompted it asks.
export function operation(account: Account, queued: JellyfinSession | null, prompt: boolean) {
  let quiet = false
  const hold = account.hold(async (serverURL) => {
    if (!sendsInTheClear(serverURL)) return true
    quiet = !prompt
    if (prompt && !(await maySendSecret(serverURL, 'Jellyfin sign-in'))) throw unencryptedRefused('Your favourites did not change')
    return prompt
  })
  let asked: Promise<JellyfinSession | null> | undefined
  const signedIn = () =>
    (asked ??= queued
      ? Promise.resolve(queued)
      : hold.signedIn().catch((error: unknown) => {
          if (quiet) return null
          throw error
        }))
  return { signedIn, signal: account.signal, release: hold.release }
}

// Aborts when either does, so a query cancelled by its screen or ended with its account stops its request.
export function either(first: AbortSignal | undefined, second: AbortSignal) {
  const both = new AbortController()
  const abort = () => both.abort()
  for (const signal of [first, second]) {
    if (signal?.aborted) abort()
    signal?.addEventListener('abort', abort, { once: true })
  }
  return both.signal
}

// The provider connects a new account in an effect, which runs after the effects of the screens below it that start these
// queries; a tick later all of them have run.
export const settled = () => Promise.resolve()
