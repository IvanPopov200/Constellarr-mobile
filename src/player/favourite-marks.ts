import type { QueryClient } from '@tanstack/react-query'

import type { AudioItem } from '@/api/jellyfin'

// Every heart reads this one cache entry: whether each Jellyfin song or album the app has heard about is a favourite.
export const marksKey = ['playback', 'favourite-marks'] as const
// The Favourites view's list; a saved favourite makes it stale, so it is read again the next time it shows.
export const favouritesKey = ['playback', 'favourites', 'list'] as const

export type Marks = Partial<Record<string, boolean>>

type Writes = {
  // What the person last chose, what Jellyfin last confirmed, and the write under way, for items with one.
  wanted: Map<string, boolean>
  confirmed: Map<string, boolean | undefined>
  pending: Map<string, Promise<void>>
  // When each item's last write settled, counted in reads started, so an answer older than a write cannot undo it.
  settled: Map<string, number>
  reads: number
}

const all = new WeakMap<QueryClient, Writes>()
const writesOf = (queries: QueryClient) => {
  const found = all.get(queries)
  if (found) return found
  const fresh: Writes = { wanted: new Map(), confirmed: new Map(), pending: new Map(), settled: new Map(), reads: 0 }
  all.set(queries, fresh)
  return fresh
}

const mark = (queries: QueryClient, change: Marks) => queries.setQueryData<Marks>(marksKey, (old) => ({ ...old, ...change }))

// Call before asking Jellyfin about items; the function it returns takes the answer. An item with a write under way, or one
// settled since the question went out, keeps the person's choice.
export function reading(queries: QueryClient) {
  const writes = writesOf(queries)
  const at = ++writes.reads
  return (items: Pick<AudioItem, 'Id' | 'UserData'>[]) => {
    const change: Marks = {}
    for (const { Id, UserData } of items) {
      if (UserData?.IsFavorite === undefined || writes.pending.has(Id) || (writes.settled.get(Id) ?? 0) >= at) continue
      writes.confirmed.set(Id, UserData.IsFavorite)
      change[Id] = UserData.IsFavorite
    }
    if (Object.keys(change).length > 0) mark(queries, change)
  }
}

// Shows the choice at once and saves it with write, one write per item at a time; when its turn comes a write sends the latest
// choice, or nothing if Jellyfin already holds it, so quick presses settle on the last. Rejects, with the heart put back to
// what Jellyfin holds, only when the last press's write fails.
export function setFavourite(queries: QueryClient, itemId: string, on: boolean, write: (on: boolean) => Promise<boolean>) {
  const writes = writesOf(queries)
  if (!writes.pending.has(itemId)) writes.confirmed.set(itemId, queries.getQueryData<Marks>(marksKey)?.[itemId])
  writes.wanted.set(itemId, on)
  mark(queries, { [itemId]: on })
  const run = (writes.pending.get(itemId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const wanted = writes.wanted.get(itemId) ?? on
      if (wanted !== writes.confirmed.get(itemId)) writes.confirmed.set(itemId, await write(wanted))
    })
  writes.pending.set(itemId, run)
  const settle = () => {
    if (writes.pending.get(itemId) !== run) return false
    writes.pending.delete(itemId)
    writes.wanted.delete(itemId)
    writes.settled.set(itemId, writes.reads)
    mark(queries, { [itemId]: writes.confirmed.get(itemId) })
    void queries.invalidateQueries({ queryKey: favouritesKey, refetchType: 'none' })
    return true
  }
  return run.then(
    () => void settle(),
    (error: unknown) => {
      if (settle()) throw error
    },
  )
}
