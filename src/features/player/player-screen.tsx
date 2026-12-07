import { useQuery } from '@tanstack/react-query'
import { router, useLocalSearchParams } from 'expo-router'
import * as ScreenOrientation from 'expo-screen-orientation'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { ApiError } from '@/api/client'
import { loadPlayback } from '@/api/playback'
import { Notice } from '@/features/player/notice'
import { PlaybackView } from '@/features/player/playback-view'
import { formatTime, resumePoint } from '@/features/player/time'
import { targetFromParams } from '@/player/route'
import { useApi } from '@/session/session'
import { colors } from '@/theme/tokens'

// Films want the long edge; whatever the app allowed before comes back when the player closes.
function useLandscape() {
  useEffect(() => {
    const previous = ScreenOrientation.getOrientationLockAsync()
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {})
    return () => {
      previous.then((lock) => ScreenOrientation.lockAsync(lock)).catch(() => ScreenOrientation.unlockAsync().catch(() => {}))
    }
  }, [])
}

export function PlayerScreen() {
  const target = targetFromParams(useLocalSearchParams())
  const client = useApi()
  const [quality, setQuality] = useState<number>()
  // Undefined until the person has chosen between resuming and starting over, when there is a choice.
  const [start, setStart] = useState<number>()
  const playback = useQuery({
    queryKey: ['playback', target, quality],
    queryFn: () => loadPlayback(client, target!, quality),
    enabled: target !== null,
    // Each load opens a play session on Jellyfin and the result holds its token, so it is neither reused nor kept.
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  })
  useLandscape()

  const close = () => router.back()
  const closeAction = { label: 'Close', onPress: close }
  const data = playback.data
  const resume = data ? resumePoint(data.resume, data.duration) : 0

  let content
  if (!target) content = <Notice title="There is nothing to play" note="The link that opened the player did not name a movie or an episode." actions={[closeAction]} />
  else if (playback.isFetching) content = <Notice busy title="Getting the stream ready" actions={[closeAction]} />
  else if (playback.isError)
    content = (
      <Notice
        title="This title cannot play right now"
        note={playback.error instanceof ApiError ? playback.error.message : 'Something went wrong while getting the stream ready.'}
        actions={[{ label: 'Try again', onPress: () => void playback.refetch() }, closeAction]}
      />
    )
  else if (!data) content = null
  else if (start === undefined && resume > 0)
    content = (
      <Notice
        title={data.title}
        note={`You stopped at ${formatTime(resume)}.`}
        actions={[{ label: `Resume from ${formatTime(resume)}`, onPress: () => setStart(resume) }, { label: 'Start over', onPress: () => setStart(0) }, closeAction]}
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
      <StatusBar hidden />
      {content}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
})
