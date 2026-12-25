import { router, useIsFocused } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'
import { useEffect, useState } from 'react'
import { AccessibilityInfo, Keyboard, Platform, Pressable, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { IconButton, PlayPause } from '@/features/music/controls'
import { barShown } from '@/features/music/model'
import { useMusic, useMusicProgress, useMusicQueued } from '@/player'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { Poster } from '@/ui/poster'
import { routes } from '@/ui/routes'
import { Text } from '@/ui/text'

// iOS 26 holds the mini player in the tab bar's own accessory; older iOS and Android get our bar above the tab bar.
export const usesAccessory = Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26

function useKeyboardOpen() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const [show, hide] = Platform.OS === 'ios' ? (['keyboardWillShow', 'keyboardWillHide'] as const) : (['keyboardDidShow', 'keyboardDidHide'] as const)
    const subscriptions = [Keyboard.addListener(show, () => setOpen(true)), Keyboard.addListener(hide, () => setOpen(false))]
    return () => subscriptions.forEach((subscription) => subscription.remove())
  }, [])
  return open
}

// A screen reader hears each notice once, from the screen in front.
export function useAnnouncedNotice(inFront: boolean) {
  const { notice } = useMusic()
  useEffect(() => {
    if (inFront && notice) AccessibilityInfo.announceForAccessibility(notice.message)
  }, [inFront, notice])
}

function ProgressLine() {
  const { position, duration } = useMusicProgress()
  return (
    <View style={styles.rail} pointerEvents="none">
      <View style={[styles.fill, { width: `${duration > 0 ? Math.min(position / duration, 1) * 100 : 0}%` }]} />
    </View>
  )
}

// Artwork, song and artist, play or pause and next; the rest opens Now Playing. In the iOS accessory it fits the capsule iOS
// draws, and compact is the accessory inline with the tab bar.
function MiniPlayer({ accessory = false, compact = false, progress = false }: { accessory?: boolean; compact?: boolean; progress?: boolean }) {
  const { current, next } = useMusic()
  if (!current) return null
  return (
    <View style={[styles.player, accessory && styles.inAccessory]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${current.title}, ${current.artist}`}
        accessibilityHint="Opens Now Playing"
        onPress={() => router.push(routes.nowPlaying)}
        style={({ pressed }) => [styles.open, accessory && styles.openInAccessory, pressed && styles.pressed]}>
        <Poster src={current.cover} title={current.album} kind="music" width={accessory ? (compact ? 24 : 32) : 40} rounded={radius.sm} />
        <View style={styles.titles}>
          <Text variant="section" numberOfLines={1} maxFontSizeMultiplier={accessory ? 1.2 : 1.4}>
            {current.title}
          </Text>
          {compact ? null : (
            <Text variant="label" tone="mutedForeground" numberOfLines={1} maxFontSizeMultiplier={accessory ? 1.2 : 1.4}>
              {current.artist}
            </Text>
          )}
        </View>
      </Pressable>
      <PlayPause />
      {compact ? null : <IconButton label="Next song" ios="forward.fill" android="skip_next" onPress={() => void next()} />}
      {progress ? <ProgressLine /> : null}
    </View>
  )
}

// The content of NativeTabs.BottomAccessory, which iOS mounts once per placement, so everything it shows comes from the queue.
export function MusicAccessory() {
  return <MiniPlayer accessory compact={NativeTabs.BottomAccessory.usePlacement() === 'inline'} />
}

// Below each tab's stack: the queue's notice and, without the iOS accessory, the mini player. The stack ends above them, so no
// list ends underneath, and the safe area lifts them over the tab bar where it floats over the screen.
export function MusicBar() {
  const queued = useMusicQueued()
  const { notice, dismissNotice } = useMusic()
  const keyboard = useKeyboardOpen()
  const focused = useIsFocused()
  useAnnouncedNotice(focused)
  const bar = barShown({ queued, keyboard, accessory: usesAccessory })
  if (!bar && (!notice || keyboard)) return null
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.dock}>
      {notice ? (
        <Callout tone="warning" action={<Button label="Dismiss" size="sm" variant="outline" onPress={dismissNotice} />}>
          {notice.message}
        </Callout>
      ) : null}
      {bar ? (
        <View style={styles.bar}>
          <MiniPlayer progress={focused} />
        </View>
      ) : null}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  dock: { gap: space.sm, paddingHorizontal: space.sm, paddingBottom: space.sm, backgroundColor: colors.background },
  bar: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong, backgroundColor: colors.raised, overflow: 'hidden' },
  player: { flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingRight: space.xs },
  inAccessory: { minHeight: 0 },
  openInAccessory: { paddingVertical: 0, paddingLeft: space.sm, gap: space.sm },
  open: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingLeft: space.md },
  pressed: { opacity: 0.6 },
  titles: { flex: 1, minWidth: 0 },
  rail: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, backgroundColor: colors.border },
  fill: { height: '100%', backgroundColor: colors.mutedForeground },
})
