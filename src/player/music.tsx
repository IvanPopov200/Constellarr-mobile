import { createContext, use, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'

import { jellyfinSession } from '@/api/jellyfin'
import { createMusicQueue, type MusicQueue } from '@/player/music-queue'
import { musicEngine } from '@/player/nitro-music'
import { maySendSecret } from '@/session/consent'
import { useSession } from '@/session/session'

export type { MusicProgress, MusicSnapshot, QueueEntry, Song } from '@/player/music-queue'

const MusicContext = createContext<MusicQueue | null>(null)

// One queue for the app, mounted above the routes, so music outlives every screen.
export function MusicProvider({ children }: { children: ReactNode }) {
  const { client } = useSession()
  const [queue] = useState(() => createMusicQueue({ engine: musicEngine, mayReach: (serverURL) => maySendSecret(serverURL, 'Jellyfin sign-in') }))
  useEffect(() => queue.start(), [queue])
  // Signing out, or switching to another server or account, ends the music of the last one.
  useEffect(() => {
    queue.connect(client && (() => jellyfinSession(client)))
    return () => void queue.actions.clear()
  }, [client, queue])
  return <MusicContext value={queue}>{children}</MusicContext>
}

function useQueue() {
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
