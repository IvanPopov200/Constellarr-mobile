import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'

import { audioItems, favouriteItems, jellyfinSession, saveFavourite, unencryptedRefused, type JellyfinSession } from '@/api/jellyfin'
import { favouritesKey, marksKey, reading, toggleFavourite, type Marks } from '@/player/favourite-marks'
import { useQueue } from '@/player/music'
import { maySendSecret } from '@/session/consent'
import { useApi } from '@/session/session'
import { sendsInTheClear } from '@/session/setup'

// The person's favourites live on their Jellyfin account, read and written with the queue's sign-in while music is queued and
// otherwise with one from Constellarr. Unprompted it gives up (null) wherever the person would be asked something, the
// "Not encrypted" warning or the password step; prompted it asks.
function useSignIn() {
  const queue = useQueue()
  const client = useApi()
  return async (prompt: boolean, signal?: AbortSignal) => {
    const held = queue.signedIn()
    if (held) return held
    const session = await jellyfinSession(client, signal)
    if (!sendsInTheClear(session.serverURL)) return session
    if (!prompt) return null
    if (await maySendSecret(session.serverURL, 'Jellyfin sign-in')) return session
    throw unencryptedRefused('Your favourites did not change')
  }
}

// Whether a Jellyfin song or album is a favourite; undefined until known.
export const useFavourite = (itemId: string | undefined) =>
  useQuery({ queryKey: marksKey, queryFn: skipToken, select: (marks: Marks) => (itemId ? marks[itemId] : undefined) }).data

// Learns, without asking the person anything, which of a page's songs and albums are favourites; ones already known, such as
// queued songs, are not asked again.
export function useFavouriteMarks(ids: string[]) {
  const queries = useQueryClient()
  const signIn = useSignIn()
  useQuery({
    queryKey: ['playback', 'favourites', 'items', ids.join(',')],
    queryFn: async ({ signal }) => {
      const known = queries.getQueryData<Marks>(marksKey) ?? {}
      const unknown = ids.filter((id) => known[id] === undefined)
      const session = unknown.length > 0 ? await signIn(false, signal) : null
      if (!session) return false
      const heard = reading(queries)
      heard(await audioItems(session, unknown, signal))
      return true
    },
    enabled: ids.length > 0,
    retry: false,
  })
}

// Turns a favourite on or off at once and saves it; rejects, with the heart put back, when Jellyfin refuses, the sign-in needs
// the person's Jellyfin password, or they decline the "Not encrypted" warning.
export function useToggleFavourite() {
  const queries = useQueryClient()
  const signIn = useSignIn()
  return (itemId: string) => {
    // One sign-in per press, asked for only when the press needs Jellyfin, serves both its read and its write.
    let session: Promise<JellyfinSession> | undefined
    const signedIn = () => (session ??= signIn(true).then((held) => held!))
    // A heart shown without a state is read first, so the press turns it the right way.
    const read = async () => {
      const heard = reading(queries)
      const items = await audioItems(await signedIn(), [itemId])
      heard(items)
      return items[0]?.UserData?.IsFavorite ?? false
    }
    return toggleFavourite(queries, itemId, read, async (wanted) => saveFavourite(await signedIn(), itemId, wanted))
  }
}

// The Favourites view's songs and albums from Jellyfin: null when reading them would ask the person something, until show()
// asks it.
export function useFavouriteItems(enabled: boolean) {
  const queries = useQueryClient()
  const signIn = useSignIn()
  const load = async (prompt: boolean, signal?: AbortSignal) => {
    const session = await signIn(prompt, signal)
    if (!session) return null
    const heard = reading(queries)
    const items = await favouriteItems(session, signal)
    heard(items)
    return items
  }
  const query = useQuery({ queryKey: favouritesKey, queryFn: ({ signal }) => load(false, signal), enabled })
  return { query, show: async () => void queries.setQueryData(favouritesKey, await load(true)) }
}
