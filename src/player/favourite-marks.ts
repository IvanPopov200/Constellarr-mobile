import type { QueryClient } from '@tanstack/react-query'

import { ApiError } from '@/api/client'
import { saveFavourite, type AudioItem, type JellyfinSession } from '@/api/jellyfin'

// Every heart reads this one cache entry: whether each Jellyfin song or album the app has heard about is a favourite.
export const marksKey = ['playback', 'favourite-marks'] as const
// The Favourites view's list; a saved favourite makes it stale, so it is read again the next time it shows.
export const favouritesKey = ['playback', 'favourites', 'list'] as const
// The albums they last played (recent.ts), which end with the account as their hearts do.
export const recentKey = ['playback', 'recent'] as const

export type Marks = Partial<Record<string, boolean>>

// Whose favourites these are: the account, from connecting until signing out or switching. Once its signal has aborted,
// nothing begun for it changes a heart, writes, or reports a failure.
export type Owner = { signal: AbortSignal }

type Books = {
  // What the person last chose, what Jellyfin last confirmed, and the write under way, for items with one.
  wanted: Map<string, boolean>
  confirmed: Map<string, boolean | undefined>
  pending: Map<string, Promise<void>>
  // When each item's last write settled, counted in reads started, so an answer older than a write cannot undo it.
  settled: Map<string, number>
  reads: number
  // Each item's presses, decided one after another.
  turns: Map<string, Promise<void>>
}

const all = new WeakMap<Owner, Books>()
// The first time an account reads or writes, its end is watched: then every heart and list starts over, and the screens
// showing them ask again for whoever comes next, the same Constellarr connection with another Jellyfin user included.
const booksOf = (queries: QueryClient, owner: Owner) => {
  const found = all.get(owner)
  if (found) return found
  const fresh: Books = { wanted: new Map(), confirmed: new Map(), pending: new Map(), settled: new Map(), reads: 0, turns: new Map() }
  all.set(owner, fresh)
  const forget = () => void Promise.all([queries.resetQueries({ queryKey: marksKey }), queries.resetQueries({ queryKey: ['playback', 'favourites'] }), queries.resetQueries({ queryKey: recentKey })])
  owner.signal.addEventListener('abort', forget, { once: true })
  return fresh
}

const mark = (queries: QueryClient, owner: Owner, change: Marks) => {
  if (!owner.signal.aborted) queries.setQueryData<Marks>(marksKey, (old) => ({ ...old, ...change }))
}

// Call before asking Jellyfin about items; the function it returns takes the answer. An item with a write under way, or one
// settled since the question went out, keeps the person's choice.
export function reading(queries: QueryClient, owner: Owner) {
  const books = booksOf(queries, owner)
  const at = ++books.reads
  return (items: Pick<AudioItem, 'Id' | 'UserData'>[]) => {
    const change: Marks = {}
    for (const { Id, UserData } of items) {
      if (UserData?.IsFavorite === undefined || books.pending.has(Id) || (books.settled.get(Id) ?? 0) >= at) continue
      books.confirmed.set(Id, UserData.IsFavorite)
      change[Id] = UserData.IsFavorite
    }
    if (Object.keys(change).length > 0) mark(queries, owner, change)
  }
}

// Shows the choice at once and saves it with write, one write per item at a time; when its turn comes a write sends the latest
// choice, or nothing if Jellyfin already holds it, so quick presses settle on the last. Rejects, with the heart put back to
// what Jellyfin holds, only when the last press's write fails, and never once the owner has ended.
export function setFavourite(queries: QueryClient, itemId: string, on: boolean, write: (on: boolean) => Promise<boolean>, owner: Owner) {
  const { signal } = owner
  if (signal.aborted) return Promise.resolve()
  const books = booksOf(queries, owner)
  if (!books.pending.has(itemId)) books.confirmed.set(itemId, queries.getQueryData<Marks>(marksKey)?.[itemId])
  books.wanted.set(itemId, on)
  mark(queries, owner, { [itemId]: on })
  const run = (books.pending.get(itemId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const wanted = books.wanted.get(itemId) ?? on
      if (signal.aborted || wanted === books.confirmed.get(itemId)) return
      const held = await write(wanted)
      if (!signal.aborted) books.confirmed.set(itemId, held)
    })
  books.pending.set(itemId, run)
  const settle = () => {
    if (books.pending.get(itemId) !== run) return false
    books.pending.delete(itemId)
    books.wanted.delete(itemId)
    books.settled.set(itemId, books.reads)
    if (signal.aborted) return false
    mark(queries, owner, { [itemId]: books.confirmed.get(itemId) })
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

// Turns a heart over. Presses on one item are decided in order, each from where the one before left it, so a heart whose
// state is not known yet is read once, by the first press, and two quick presses change it twice. Resolves when the press's
// write settles.
export function toggleFavourite(queries: QueryClient, itemId: string, read: () => Promise<boolean>, write: (on: boolean) => Promise<boolean>, owner: Owner) {
  const books = booksOf(queries, owner)
  let saved: Promise<void> = Promise.resolve()
  const turn = (books.turns.get(itemId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const known = queries.getQueryData<Marks>(marksKey)?.[itemId]
      const on = known ?? (await read())
      if (!owner.signal.aborted) saved = setFavourite(queries, itemId, !on, write, owner)
    })
  books.turns.set(itemId, turn)
  void turn.finally(() => books.turns.get(itemId) === turn && books.turns.delete(itemId)).catch(() => undefined)
  return turn.then(
    () => saved,
    (error: unknown) => {
      if (!owner.signal.aborted) throw error
    },
  )
}

// A favourite set from the lock screen, for the song's account and with the sign-in it was playing under, both captured at
// the press; a refusal comes back as the message to show, and an ended account as nothing.
export const saveFromLockScreen = (queries: QueryClient, account: Owner, session: JellyfinSession, itemId: string, on: boolean) =>
  setFavourite(queries, itemId, on, (wanted) => saveFavourite(session, itemId, wanted, account.signal), account).then(
    () => undefined,
    (error: unknown) => (account.signal.aborted ? undefined : error instanceof ApiError ? error.message : 'Jellyfin did not save the favourite. Try again.'),
  )
