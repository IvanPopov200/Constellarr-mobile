import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useFocusEffect } from 'expo-router'
import { useCallback } from 'react'

import { musicSupported, playbackSupported, type PlaybackSupport } from '@/api/playback'
import { useApi, useSession } from '@/session/session'

// A server without playback routes, or one that refuses this sign-in, gets a disabled Play instead of a broken player;
// undefined while asking. Supported holds for the connection; anything else is asked again when a screen opens or comes
// back into view and when the app returns, as the server or the account may have changed. A failed check leaves Play to
// the player, which explains the failure. The server refuses with 403 both an API token, which gets no Jellyfin session,
// and an account without library.read; a token this app minted is the phone's own sign-in, so for it, or once the rechecked
// account cannot read the library, the refusal is the permission ('denied').
export function usePlaybackSupported(media: 'video' | 'music' = 'video'): PlaybackSupport | 'denied' | undefined {
  const api = useApi()
  const queries = useQueryClient()
  const { connection, can, recheck } = useSession()
  const query = useQuery({
    queryKey: [...supportKey, media],
    queryFn: async ({ signal }) => {
      const support = await (media === 'music' ? musicSupported : playbackSupported)(api, signal)
      if (support === 'forbidden') recheck()
      return support
    },
    staleTime: ({ state }) => (state.data === 'supported' ? Infinity : 0),
    gcTime: Infinity,
  })
  // Only a known refusal is asked again; joining a check already under way, such as the one mounting starts.
  useFocusEffect(
    useCallback(() => void queries.refetchQueries({ queryKey: supportKey, predicate: ({ state }) => !!state.data && state.data !== 'supported' }, { cancelRefetch: false }), [queries]),
  )
  const support = query.data ?? (query.isError ? 'supported' : undefined)
  return support === 'forbidden' && (connection?.minted || !can('library.read')) ? 'denied' : support
}

const supportKey = ['playback', 'supported'] as const

// Why Play is disabled, beside it.
export const playbackNote = (support: Exclude<PlaybackSupport, 'supported'> | 'denied', media: 'video' | 'music' = 'video') =>
  support === 'denied'
    ? 'Your account is not allowed to play from the library.'
    : support === 'forbidden'
      ? 'This server streams only to a phone signed in with a password or pairing code, not with an API token.'
      : media === 'music'
        ? 'This Constellarr server needs an update before it can play music in the app.'
        : 'This Constellarr server can’t stream to the app yet.'
