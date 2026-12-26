import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useFocusEffect } from 'expo-router'
import { useCallback } from 'react'

import { recentlyPlayed } from '@/api/jellyfin'
import { reading, recentKey } from '@/player/favourite-marks'
import { useQueue } from '@/player/music'
import { either, operation, settled } from '@/player/operation'

const minute = 60_000

// The Jellyfin albums the person last played songs from, newest first; read without asking the person anything, so it is empty
// where that would take their password or a warning. Playing music changes it, which nothing announces: coming back to a
// screen that shows it reads it again once it is a minute old.
export function useRecentlyPlayed(enabled: boolean) {
  const queries = useQueryClient()
  const queue = useQueue()
  useFocusEffect(useCallback(() => void queries.refetchQueries({ queryKey: recentKey, type: 'active', stale: true }), [queries]))
  return useQuery({
    queryKey: recentKey,
    queryFn: async ({ signal }) => {
      await settled()
      const account = queue.account()
      if (!account) return []
      const work = operation(account, queue.signedIn(), false)
      try {
        const heard = reading(queries, account)
        const session = await work.signedIn()
        if (!session || work.signal.aborted) return []
        const songs = await recentlyPlayed(session, either(signal, work.signal))
        heard(songs)
        const albums = new Map<string, string>()
        for (const { AlbumId, UserData } of songs) if (AlbumId && !albums.has(AlbumId)) albums.set(AlbumId, UserData?.LastPlayedDate ?? '')
        return [...albums].map(([itemId, playedAt]) => ({ itemId, playedAt }))
      } finally {
        work.release()
      }
    },
    enabled,
    staleTime: minute,
    retry: false,
  })
}
