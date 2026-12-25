import { Stack } from 'expo-router'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { scrollTo, useAnimatedRef, useAnimatedStyle, useFrameCallback, useScrollOffset, useSharedValue, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'

import { clearAsks } from '@/features/music/model'
import { edgeScroll, rowAt, rowShift } from '@/features/music/reorder'
import { useMusic, type QueueEntry } from '@/player'
import { colors, radius, space } from '@/theme/tokens'
import { confirm } from '@/ui/confirm'
import { Icon } from '@/ui/icon'
import { Poster } from '@/ui/poster'
import { Text } from '@/ui/text'

// The handle at the end of each row is where a drag starts, so the rest of the row scrolls and taps as usual.
const handle = 52

type Drag = { from: SharedValue<number>; to: SharedValue<number> }

function Song({ entry, playing, played }: { entry: QueueEntry; playing: boolean; played: boolean }) {
  return (
    <>
      <Poster src={entry.cover} title={entry.album} kind="music" width={40} rounded={radius.sm} />
      <View style={styles.titles}>
        <Text numberOfLines={1} tone={played ? 'mutedForeground' : 'foreground'} style={playing && styles.playing} maxFontSizeMultiplier={2}>
          {entry.title}
        </Text>
        <Text variant="label" tone={played ? 'faintForeground' : 'mutedForeground'} numberOfLines={1} maxFontSizeMultiplier={2}>
          {entry.artist}
        </Text>
      </View>
      {playing ? <Icon ios="speaker.wave.2.fill" android="volume_up" size={14} /> : null}
    </>
  )
}

function Row({ entry, index, count, current, height, drag }: { entry: QueueEntry; index: number; count: number; current: number; height: number; drag: Drag }) {
  const music = useMusic()
  const playing = index === current
  // The song the queue ended on plays again like any other.
  const plays = !playing || music.state === 'ended'
  // The held row is drawn by the list as it follows the finger; the rows it passes make room.
  const moving = useAnimatedStyle(
    () => ({ opacity: drag.from.get() === index ? 0 : 1, transform: [{ translateY: rowShift(index, drag.from.get(), drag.to.get()) * height }] }),
    [index, height],
  )
  const actions = [
    ...(plays ? [{ name: 'activate', label: 'Play' }] : []),
    ...(index > 0 ? [{ name: 'up', label: 'Move up' }] : []),
    ...(index < count - 1 ? [{ name: 'down', label: 'Move down' }] : []),
    { name: 'remove', label: 'Remove from queue' },
  ]
  const act = (name: string) => {
    if (name === 'activate' && plays) void music.skipTo(entry.id)
    if (name === 'up') void music.move(index, index - 1)
    if (name === 'down') void music.move(index, index + 1)
    if (name === 'remove') void music.remove(entry.id)
  }
  return (
    <Animated.View style={[styles.row, { height }, moving]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${entry.title}, ${entry.artist}`}
        accessibilityValue={{ text: `${playing ? 'Playing, ' : ''}${index + 1} of ${count}` }}
        accessibilityState={{ selected: playing }}
        accessibilityActions={actions}
        onAccessibilityAction={({ nativeEvent }) => act(nativeEvent.actionName)}
        onPress={() => act('activate')}
        style={({ pressed }) => [styles.song, pressed && styles.pressed]}>
        <Song entry={entry} playing={playing} played={index < current} />
      </Pressable>
      {/* The row's actions offer these to screen readers. */}
      <Pressable accessibilityElementsHidden importantForAccessibility="no-hide-descendants" hitSlop={8} onPress={() => act('remove')} style={({ pressed }) => [styles.remove, pressed && styles.pressed]}>
        <Icon ios="xmark" android="close" size={14} tone="faintForeground" />
      </Pressable>
      <View style={styles.handle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon ios="line.3.horizontal" android="drag_handle" size={18} tone="faintForeground" />
      </View>
    </Animated.View>
  )
}

// What is queued, scrolled to the song playing: tap to play, drag the handle to reorder, the cross removes. Rows are one height, so
// a long queue only lays out what is on screen and a finger's place names a row.
export function QueueScreen() {
  const music = useMusic()
  const { fontScale } = useWindowDimensions()
  const { bottom } = useSafeAreaInsets()
  const height = Math.round(64 * Math.min(Math.max(fontScale, 1), 2))
  const list = useAnimatedRef<Animated.FlatList<QueueEntry>>()
  const scroll = useScrollOffset(list)
  const from = useSharedValue(-1)
  const to = useSharedValue(-1)
  const finger = useSharedValue(0)
  const grab = useSharedValue(0)
  // Whether a finger holds a row; the rows stay where they were dropped until the queue has their new order.
  const holding = useSharedValue(false)
  const visible = useSharedValue(0)
  const count = useSharedValue(music.queue.length)
  const [held, setHeld] = useState(-1)
  useEffect(() => count.set(music.queue.length), [count, music.queue.length])

  // The rows come back to rest only once the queue has their new order, so none jumps back first.
  const rest = () => {
    from.set(-1)
    to.set(-1)
    setHeld(-1)
  }
  const dropped = useRef(false)
  useLayoutEffect(() => {
    if (dropped.current) rest()
    dropped.current = false
  })
  const drop = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return rest()
    dropped.current = true
    void music.move(fromIndex, toIndex)
  }
  const lifted = music.queue[held]

  const drag = usePanGesture({
    // Only the column of handles takes the drag, at once, before the list can take the touch for scrolling.
    hitSlop: { right: 0, width: handle },
    minDistance: 0,
    onActivate: (event) => {
      const row = rowAt(event.y + scroll.get(), height, count.get())
      grab.set(event.y + scroll.get() - row * height)
      finger.set(event.y)
      from.set(row)
      to.set(row)
      holding.set(true)
      scheduleOnRN(setHeld, row)
    },
    onUpdate: (event) => {
      finger.set(event.y)
      to.set(rowAt(event.y + scroll.get(), height, count.get()))
    },
    onFinalize: () => {
      if (!holding.get()) return
      holding.set(false)
      scheduleOnRN(drop, from.get(), to.get())
    },
  })

  // Near the top or bottom edge the list scrolls under the held row, so a song can travel the whole queue.
  useFrameCallback(() => {
    if (!holding.get()) return
    const step = edgeScroll(finger.get(), visible.get())
    if (step === 0) return
    const end = Math.max(0, count.get() * height + bottom - visible.get())
    const y = Math.min(Math.max(scroll.get() + step, 0), end)
    scrollTo(list, 0, y, false)
    to.set(rowAt(finger.get() + y, height, count.get()))
  })

  const following = useAnimatedStyle(() => ({ transform: [{ translateY: finger.get() - grab.get() }] }))

  const clear = () => {
    const songs = music.queue.length
    if (!clearAsks(songs)) return void music.clear()
    void confirm({ title: 'Clear the queue?', message: `All ${songs} songs will be taken out of the queue and the music will stop.`, confirmLabel: 'Clear', action: music.clear })
  }

  return (
    <View style={styles.screen} onLayout={({ nativeEvent }) => visible.set(nativeEvent.layout.height)}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear the queue" hitSlop={10} onPress={clear}>
              <Text tone="destructive" style={styles.clear}>
                Clear
              </Text>
            </Pressable>
          ),
        }}
      />
      <GestureDetector gesture={drag}>
        <View style={styles.screen}>
          <Animated.FlatList
            ref={list}
            data={music.queue}
            keyExtractor={(entry) => entry.id}
            getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
            initialScrollIndex={Math.max(0, music.index)}
            contentInsetAdjustmentBehavior="never"
            contentContainerStyle={{ paddingBottom: bottom }}
            renderItem={({ item, index }) => (
              <Row entry={item} index={index} count={music.queue.length} current={music.index} height={height} drag={{ from, to }} />
            )}
          />
          {lifted ? (
            <Animated.View pointerEvents="none" style={[styles.held, { height }, following]}>
              <View style={styles.song}>
                <Song entry={lifted} playing={held === music.index} played={false} />
              </View>
              <View style={styles.handle}>
                <Icon ios="line.3.horizontal" android="drag_handle" size={18} tone="foreground" />
              </View>
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, backgroundColor: colors.background },
  song: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: space.lg },
  pressed: { opacity: 0.6 },
  titles: { flex: 1, minWidth: 0, gap: 2 },
  playing: { fontWeight: '600' },
  remove: { width: 36, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  handle: { width: handle, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  held: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.raised, boxShadow: '0 8px 24px rgba(0, 0, 0, 0.5)' },
  clear: { fontWeight: '600' },
})
