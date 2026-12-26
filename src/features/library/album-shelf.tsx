import { useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet } from 'react-native'
import Animated, { interpolate, useAnimatedReaction, useAnimatedRef, useAnimatedStyle, useScrollOffset, type SharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { coverPath, type Album } from '@/api/music'
import { radius, space } from '@/theme/tokens'
import { usePageSize } from '@/ui/page'
import { Poster } from '@/ui/poster'
import { routes } from '@/ui/routes'

export type Shelved = { album: Album; note: string }

// Covers side by side, the one in the middle in front and full size. Swiping, or tapping a neighbour, brings another there;
// tapping the middle one opens it.
export function AlbumShelf({ albums, chosen, onChoose }: { albums: Shelved[]; chosen: number; onChoose: (index: number) => void }) {
  const router = useRouter()
  const { width, height } = usePageSize()
  const cover = Math.round(Math.min(320, height * 0.5, width * 0.585))
  const step = Math.round(cover * 0.8)
  const shelf = useAnimatedRef<Animated.ScrollView>()
  const offset = useScrollOffset(shelf)
  useAnimatedReaction(
    () => Math.max(0, Math.min(albums.length - 1, Math.round(offset.get() / step))),
    (index, before) => {
      if (before !== null && index !== before) scheduleOnRN(onChoose, index)
    },
    [step, albums.length],
  )
  return (
    <Animated.ScrollView ref={shelf} horizontal showsHorizontalScrollIndicator={false} snapToInterval={step} decelerationRate="fast" style={[styles.shelf, { height: cover + space.xxl }]} contentContainerStyle={{ paddingHorizontal: (width - step) / 2 }}>
      {albums.map(({ album, note }, index) => (
        <Slot key={album.id} index={index} step={step} offset={offset}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${album.title}, ${note}`} onPress={() => (index === chosen ? router.push(routes.album(album.id)) : shelf.current?.scrollTo({ x: index * step, animated: true }))}>
            <Poster src={coverPath(album)} title={album.title} kind="music" width={cover} rounded={radius.xl + 2} elevated />
          </Pressable>
        </Slot>
      ))}
    </Animated.ScrollView>
  )
}

function Slot({ index, step, offset, children }: { index: number; step: number; offset: SharedValue<number>; children: ReactNode }) {
  const place = useAnimatedStyle(() => {
    const away = Math.min(1, Math.abs(offset.get() / step - index))
    return { opacity: interpolate(away, [0, 1], [1, 0.5]), zIndex: Math.round((1 - away) * 10), transform: [{ scale: interpolate(away, [0, 1], [1, 0.78]) }] }
  }, [index, step])
  return <Animated.View style={[styles.slot, { width: step }, place]}>{children}</Animated.View>
}

// The chosen place, kept within a shelf that may get shorter.
export function useShelf(count: number) {
  const [chosen, setChosen] = useState(0)
  return [Math.min(chosen, Math.max(0, count - 1)), setChosen] as const
}

const styles = StyleSheet.create({
  shelf: { marginHorizontal: -space.lg, overflow: 'visible' },
  slot: { alignItems: 'center', justifyContent: 'flex-start' },
})
