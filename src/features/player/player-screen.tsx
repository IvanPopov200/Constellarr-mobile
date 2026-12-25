import { useQuery } from '@tanstack/react-query'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { ApiError } from '@/api/client'
import { needs } from '@/api/jellyfin'
import { loadPlayback } from '@/api/playback'
import { JellyfinPassword } from '@/ui/jellyfin-password'
import { Notice } from '@/features/player/notice'
import { converted, PlaybackView } from '@/features/player/playback-view'
import { resumePoint } from '@/features/player/time'
import { useMusic } from '@/player'
import { targetFromParams } from '@/player/route'
import { maySendSecret } from '@/session/consent'
import { useApi } from '@/session/session'
import { colors } from '@/theme/tokens'
import { formatClock } from '@/ui/format'

export function PlayerScreen() {
  const target = targetFromParams(useLocalSearchParams())
  const client = useApi()
  const { pause } = useMusic()
  // A film and music never play over each other.
  useEffect(() => void pause(), [pause])
  // Aborts when the player closes, so a password step still out then reloads nothing.
  const open = useRef<AbortController>(null)
  useEffect(() => {
    const life = new AbortController()
    open.current = life
    return () => life.abort()
  }, [])
  const [quality, setQuality] = useState<number>()
  // Undefined until the person has chosen between resuming and starting over, when there is a choice.
  const [start, setStart] = useState<number>()
  const playback = useQuery({
    queryKey: ['playback', target, quality],
    queryFn: ({ signal }) => loadPlayback(client, target!, (serverURL) => maySendSecret(serverURL, 'Jellyfin sign-in'), quality, signal),
    enabled: target !== null,
    // Each load opens a play session on Jellyfin and the result holds its token, so it is neither reused nor kept.
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  })

  const close = () => router.back()
  const closeAction = { label: 'Close', onPress: close }
  const data = playback.data
  const resume = data ? resumePoint(data.resume, data.duration) : 0

  let content
  if (!target) content = <Notice title="There is nothing to play" note="The link that opened the player did not name a movie or an episode." actions={[closeAction]} />
  else if (playback.isFetching) content = <Notice busy title="Getting the stream ready" actions={[closeAction]} />
  else if (needs(playback.error, 'passwordRequired')) content = <JellyfinPassword note={playback.error.message} signal={() => open.current?.signal} onConnected={() => void playback.refetch()} onClose={close} />
  else if (playback.isError)
    content = (
      <Notice
        title="This title cannot play right now"
        note={playback.error instanceof ApiError ? playback.error.message : 'Something went wrong while getting the stream ready.'}
        actions={[
          needs(playback.error, 'conversionRequired') ? { label: 'Play a converted stream', onPress: () => setQuality(converted) } : { label: 'Try again', onPress: () => void playback.refetch() },
          closeAction,
        ]}
      />
    )
  else if (!data) content = null
  else if (start === undefined && resume > 0)
    content = (
      <Notice
        title={data.title}
        note={`You stopped at ${formatClock(resume)}.`}
        actions={[{ label: `Resume from ${formatClock(resume)}`, onPress: () => setStart(resume) }, { label: 'Start over', onPress: () => setStart(0) }, closeAction]}
      />
    )
  else
    content = (
      <PlaybackView
        key={data.playSessionId}
        playback={data}
        start={start ?? 0}
        quality={quality}
        onQuality={(next, position) => {
          setStart(position)
          setQuality(next)
        }}
        onRetry={(position) => {
          setStart(position)
          void playback.refetch()
        }}
        onClose={close}
      />
    )

  return (
    <View style={styles.root}>
      {/* Films want the long edge; the navigator gives back the previous screen's orientation as the player leaves. */}
      <Stack.Screen options={{ orientation: 'landscape' }} />
      <StatusBar hidden />
      {content}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
})
