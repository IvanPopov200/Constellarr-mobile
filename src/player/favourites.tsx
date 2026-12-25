import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'

import { ApiError } from '@/api/client'
import { audioItems, favouriteItems, saveFavourite, unencryptedRefused, type JellyfinSession } from '@/api/jellyfin'
import type { Account } from '@/player/account'
import { favouritesKey, marksKey, reading, toggleFavourite, type Marks } from '@/player/favourite-marks'
import { useQueue } from '@/player/music'
import { maySendSecret } from '@/session/consent'
import { sendsInTheClear } from '@/session/setup'

// The person's favourites live on their Jellyfin account. Every read or write captures the account when it starts and works
// only for it: it signs in through that account, checks its signal after each await and hands it to fetch, so nothing begun
// before a sign-out or a switch reaches another person's Jellyfin or changes their hearts, and it ends without a word.

// One operation's sign-in: the queue's while music is queued, so the person is not asked again, otherwise the account's own,
// which is let go when the operation ends. Unprompted it gives up (null) wherever the person would be asked something, the
// "Not encrypted" warning or the password step; prompted it asks.
function operation(account: Account, queued: JellyfinSession | null, prompt: boolean) {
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
function either(first: AbortSignal | undefined, second: AbortSignal) {
  const both = new AbortController()
  const abort = () => both.abort()
  for (const signal of [first, second]) {
    if (signal?.aborted) abort()
    signal?.addEventListener('abort', abort, { once: true })
  }
  return both.signal
}

const ended = () => new ApiError('unauthorized', 'Connect to your server to see favourites.')

// The provider connects a new account in an effect, which runs after the effects of the screens below it that start these
// queries; a tick later all of them have run.
const settled = () => Promise.resolve()

// Whether a Jellyfin song or album is a favourite; undefined until known.
export const useFavourite = (itemId: string | undefined) =>
  useQuery({ queryKey: marksKey, queryFn: skipToken, select: (marks: Marks) => (itemId ? marks[itemId] : undefined) }).data

// Learns, without asking the person anything, which of a page's songs and albums are favourites; ones already known, such as
// queued songs, are not asked again.
export function useFavouriteMarks(ids: string[]) {
  const queries = useQueryClient()
  const queue = useQueue()
  useQuery({
    queryKey: ['playback', 'favourites', 'items', ids.join(',')],
    queryFn: async ({ signal }) => {
      await settled()
      const account = queue.account()
      const known = queries.getQueryData<Marks>(marksKey) ?? {}
      const unknown = ids.filter((id) => known[id] === undefined)
      if (!account || unknown.length === 0) return false
      const work = operation(account, queue.signedIn(), false)
      try {
        const heard = reading(queries, account)
        const session = await work.signedIn()
        if (!session || work.signal.aborted) return false
        heard(await audioItems(session, unknown, either(signal, work.signal)))
        return true
      } finally {
        work.release()
      }
    },
    enabled: ids.length > 0,
    retry: false,
  })
}

// The account that is signed in now, for a press to capture and carry through any step that follows, such as the password.
export function useAccount() {
  const queue = useQueue()
  return () => queue.account()
}

// Turns a favourite on or off at once and saves it, for account, the one signed in when the person pressed; rejects, with the
// heart put back, when Jellyfin refuses, the sign-in needs the person's Jellyfin password, or they decline the "Not encrypted"
// warning. A press whose account has ended since resolves quietly, having changed nothing.
export function useToggleFavourite() {
  const queries = useQueryClient()
  const queue = useQueue()
  return async (itemId: string, account: Account) => {
    if (account.signal.aborted) return
    // Captured now, so a heart pressed just before the queue is cleared still saves with the sign-in it had.
    const work = operation(account, queue.account() === account ? queue.signedIn() : null, true)
    const session = async () => {
      const held = await work.signedIn()
      if (!held || work.signal.aborted) throw ended()
      return held
    }
    // A heart shown without a state is read first, so the press turns it the right way.
    const read = async () => {
      const heard = reading(queries, account)
      const items = await audioItems(await session(), [itemId], work.signal)
      heard(items)
      return items[0]?.UserData?.IsFavorite ?? false
    }
    try {
      await toggleFavourite(queries, itemId, read, async (wanted) => saveFavourite(await session(), itemId, wanted, work.signal), account)
    } finally {
      work.release()
    }
  }
}

// The Favourites view's songs and albums from Jellyfin: null when reading them would ask the person something, until show()
// asks it.
export function useFavouriteItems(enabled: boolean) {
  const queries = useQueryClient()
  const queue = useQueue()
  const load = async (prompt: boolean, signal?: AbortSignal) => {
    await settled()
    const account = queue.account()
    if (!account) throw ended()
    const work = operation(account, queue.signedIn(), prompt)
    try {
      const heard = reading(queries, account)
      const session = await work.signedIn()
      if (work.signal.aborted) throw ended()
      if (!session) return null
      const items = await favouriteItems(session, either(signal, work.signal))
      heard(items)
      return items
    } finally {
      work.release()
    }
  }
  const query = useQuery({ queryKey: favouritesKey, queryFn: ({ signal }) => load(false, signal), enabled })
  return {
    query,
    show: async () => {
      const account = queue.account()
      const items = await load(true)
      if (account && !account.signal.aborted) queries.setQueryData(favouritesKey, items)
    },
  }
}
