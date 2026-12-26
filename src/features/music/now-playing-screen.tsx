import { router, Stack, useIsFocused, useNavigation, type Href } from 'expo-router'
import { useEffect, useState } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { IconButton, PlayPause } from '@/features/music/controls'
import { formatNote } from '@/features/music/model'
import { useAnnouncedNotice } from '@/features/music/mini-player'
import { useMusic, useMusicProgress, useMusicQueued } from '@/player'
import { colors, radius, space } from '@/theme/tokens'
import { Ambient } from '@/ui/ambient'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { FavouriteButton } from '@/ui/favourite-button'
import { Icon } from '@/ui/icon'
import { stackOptions } from '@/ui/navigation'
import { Poster } from '@/ui/poster'
import { routes } from '@/ui/routes'
import { SeekBar } from '@/ui/seek-bar'
import { Text } from '@/ui/text'

const repeats = { off: { next: 'all', value: 'Off' }, all: { next: 'one', value: 'All songs' }, one: { next: 'off', value: 'This song' } } as const

// The sheet's own stack, Now Playing then the queue; it closes itself once nothing is queued.
export function NowPlayingStack() {
  const queued = useMusicQueued()
  const navigation = useNavigation()
  useEffect(() => {
    if (queued) return
    if (navigation.canGoBack()) navigation.goBack()
    else router.replace('/')
  }, [queued, navigation])
  return (
    <Stack screenOptions={{ ...stackOptions, headerLargeTitle: false }}>
      <Stack.Screen name="index" options={{ title: 'Now Playing', headerShown: false }} />
      <Stack.Screen name="queue" options={{ title: 'Queue' }} />
    </Stack>
  )
}

// Only the clock renders with every tick of the engine.
function Clock({ fallback, note }: { fallback: number; note: string }) {
  const { seek } = useMusic()
  const { position, duration } = useMusicProgress()
  return <SeekBar position={position} duration={duration > 0 ? duration : fallback} onSeek={(seconds) => void seek(seconds)} note={note} />
}

// Closing the sheet first puts the page in the tab underneath, as if that tab had opened it.
const openInTab = (href: Href) => {
  router.back()
  router.push(href)
}

export function NowPlayingScreen() {
  const music = useMusic()
  const insets = useSafeAreaInsets()
  const { fontScale } = useWindowDimensions()
  const [size, setSize] = useState({ width: 0, height: 0 })
  useAnnouncedNotice(useIsFocused())
  // iOS swipes its sheet down by itself; Android's modal gets the same from a downward drag on the artwork.
  const swipe = usePanGesture({
    enabled: Platform.OS === 'android',
    runOnJS: true,
    activeOffsetY: 24,
    failOffsetX: [-24, 24],
    onDeactivate: (event) => event.translationY > 96 && router.back(),
  })
  const entry = music.current
  if (!entry) return null
  const wide = size.width > size.height && size.width >= 560
  const artwork = Math.floor(wide ? Math.min(size.height - insets.top - insets.bottom - space.xxl * 2, size.width * 0.42) : Math.min(size.width - space.xl * 2, size.height * (fontScale > 1.3 ? 0.3 : 0.43), 460))
  const repeat = repeats[music.repeat]
  const following = music.queue[music.index + 1] ?? (music.repeat === 'all' ? music.queue[0] : undefined)
  return (
    <View style={styles.screen} onLayout={({ nativeEvent }) => setSize(nativeEvent.layout)}>
      <Ambient cover={entry.cover} />
      <View style={[styles.top, { paddingTop: Platform.OS === 'android' ? insets.top + space.sm : space.md, paddingLeft: insets.left + space.md, paddingRight: insets.right + space.md }]}>
        <IconButton label="Close" ios="chevron.down" android="keyboard_arrow_down" size={22} onPress={() => router.back()} />
        <Pressable accessibilityRole="link" accessibilityHint="Opens the album" hitSlop={8} onPress={() => openInTab(routes.album(entry.albumId))} style={styles.album}>
          <Text variant="label" numberOfLines={1} style={styles.albumName}>
            {entry.album}
          </Text>
        </Pressable>
        <View style={styles.balance} />
      </View>
      <ScrollView contentContainerStyle={[styles.content, wide && styles.wide, { paddingLeft: insets.left + space.xl, paddingRight: insets.right + space.xl, paddingBottom: insets.bottom + space.lg }]}>
        {size.width > 0 ? (
          <GestureDetector gesture={swipe}>
            <View style={styles.artwork}>
              <Poster src={entry.cover} title={entry.album} kind="music" width={artwork} elevated rounded={20} />
            </View>
          </GestureDetector>
        ) : null}
        <View style={[styles.details, wide && styles.detailsWide]}>
          <View style={styles.titleRow}>
            <View style={styles.titles}>
              <Text variant="heading" numberOfLines={2} accessibilityRole="header" style={styles.title}>
                {entry.title}
              </Text>
              <Pressable accessibilityRole="link" accessibilityHint="Opens the artist" hitSlop={4} onPress={() => openInTab(routes.artist(entry.artistId))} style={styles.link}>
                <Text numberOfLines={1} style={styles.artist}>
                  {entry.artist}
                </Text>
              </Pressable>
            </View>
            <FavouriteButton itemId={entry.itemId} title={entry.title} size={26} />
          </View>
          <Clock key={entry.id} fallback={entry.duration} note={formatNote(entry)} />
          <View style={styles.controls}>
            <IconButton label="Shuffle" ios="shuffle" android="shuffle" tone={music.shuffle ? 'foreground' : 'mutedForeground'} state={{ selected: music.shuffle }} onPress={() => void music.setShuffle(!music.shuffle)} />
            <IconButton label="Previous song" ios="backward.fill" android="skip_previous" size={30} onPress={() => void music.previous()} />
            <PlayPause size={40} filled />
            <IconButton label="Next song" ios="forward.fill" android="skip_next" size={30} onPress={() => void music.next()} />
            <IconButton
              label="Repeat"
              ios={music.repeat === 'one' ? 'repeat.1' : 'repeat'}
              android={music.repeat === 'one' ? 'repeat_one' : 'repeat'}
              tone={music.repeat === 'off' ? 'mutedForeground' : 'foreground'}
              state={{ selected: music.repeat !== 'off' }}
              value={repeat.value}
              onPress={() => void music.setRepeat(repeat.next)}
            />
          </View>
          {music.notice ? (
            <Callout tone="warning" action={<Button label="Dismiss" size="sm" variant="outline" onPress={music.dismissNotice} />}>
              {music.notice.message}
            </Callout>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={following ? `Up next, ${following.title}` : 'Queue'}
            accessibilityHint="Opens the queue"
            onPress={() => router.push(routes.queue)}
            style={({ pressed }) => [styles.next, pressed && styles.pressed]}>
            {following ? <Poster src={following.cover} title={following.album} kind="music" width={40} /> : null}
            <View style={styles.titles}>
              <Text variant="label" tone="mutedForeground" numberOfLines={1}>
                {following ? 'Up next' : 'Queue'}
              </Text>
              <Text numberOfLines={1} style={styles.nextTitle}>
                {following?.title ?? 'This is the last song'}
              </Text>
            </View>
            <Icon ios="list.bullet" android="queue_music" size={20} tone="mutedForeground" />
          </Pressable>
        </View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  top: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  album: { flex: 1, minWidth: 0 },
  albumName: { fontSize: 13, lineHeight: 18, fontWeight: '600', textAlign: 'center', color: 'rgba(245,245,247,0.84)' },
  balance: { width: 44 },
  content: { flexGrow: 1, justifyContent: 'space-evenly', gap: space.lg },
  wide: { flexDirection: 'row', alignItems: 'center', gap: space.xl },
  artwork: { alignItems: 'center' },
  details: { gap: space.lg, width: '100%', maxWidth: 520, alignSelf: 'center' },
  detailsWide: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  titles: { flex: 1, minWidth: 0 },
  title: { fontSize: 22, lineHeight: 28 },
  link: { alignSelf: 'flex-start', maxWidth: '100%' },
  artist: { fontSize: 16, color: 'rgba(245,245,247,0.78)' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  next: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.xxl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
    backgroundColor: 'rgba(34,34,37,0.6)',
  },
  nextTitle: { fontWeight: '500' },
  pressed: { opacity: 0.7 },
})
