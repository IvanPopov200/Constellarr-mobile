import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, use, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'

import { jellyfinSession } from '@/api/jellyfin'
import { createAccount } from '@/player/account'
import { marksKey, reading, saveFromLockScreen, type Marks } from '@/player/favourite-marks'
import { createMusicQueue, type MusicQueue } from '@/player/music-queue'
import { musicEngine } from '@/player/nitro-music'
import { maySendSecret } from '@/session/consent'
import { useSession } from '@/session/session'

export type { MusicProgress, MusicSnapshot, QueueEntry, Song } from '@/player/music-queue'

const MusicContext = createContext<MusicQueue | null>(null)

// One queue for the app, mounted above the routes, so music outlives every screen.
export function MusicProvider({ children }: { children: ReactNode }) {
  const { client } = useSession()
  const queries = useQueryClient()
  const [queue] = useState(() => {
    const created = createMusicQueue({
      engine: musicEngine,
      // Answers for an account that has since ended change no heart.
      reading: () => {
        const account = created.account()
        return account ? reading(queries, account) : undefined
      },
      // A press on the lock screen saves for the account and with the sign-in it was made under, captured now.
      favourite: (itemId, on) => {
        const [account, session] = [created.account(), created.signedIn()]
        if (account && session) void saveFromLockScreen(queries, account, session, itemId, on).then((message) => message && created.note(message))
      },
    })
    return created
  })
  useEffect(() => queue.start(), [queue])
  // The lock screen's heart follows the hearts on screen.
  const { data: marks } = useQuery<Marks>({ queryKey: marksKey, queryFn: skipToken })
  useEffect(() => queue.setFavourites(marks ?? {}), [marks, queue])
  // One account per connection: signing out, or switching to another server or account, ends the last one and its music.
  useEffect(() => {
    const account = client && createAccount(() => jellyfinSession(client), (serverURL) => maySendSecret(serverURL, 'Jellyfin sign-in'))
    queue.connect(account)
    return () => {
      void queue.actions.clear()
      account?.end()
    }
  }, [client, queue])
  return <MusicContext value={queue}>{children}</MusicContext>
}

export function useQueue() {
  const queue = use(MusicContext)
  if (!queue) throw new Error('useMusic needs a MusicProvider above it')
  return queue
}

// What is queued and the controls; position lives in useMusicProgress, so this does not render with every clock tick.
export function useMusic() {
  const queue = useQueue()
  return { ...useSyncExternalStore(queue.subscribe, queue.getSnapshot), ...queue.actions }
}

// Whether anything is queued, for what appears only then, without rendering on every other change.
export function useMusicQueued() {
  const queue = useQueue()
  return useSyncExternalStore(queue.subscribe, () => queue.getSnapshot().queue.length > 0)
}

export function useMusicProgress() {
  const queue = useQueue()
  return useSyncExternalStore(queue.subscribeProgress, queue.getProgress)
}
