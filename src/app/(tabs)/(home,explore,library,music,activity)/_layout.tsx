import { Stack } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { MusicBar } from '@/features/music/mini-player'
import { colors } from '@/theme/tokens'
import { floatingHeader, stackOptions } from '@/ui/navigation'

// Each tab's root lives only in its own group; the detail screens here are shared, so they push onto whichever tab opened them.
export const unstable_settings = {
  anchor: 'index',
  explore: { anchor: 'explore/index' },
  library: { anchor: 'library/index' },
  music: { anchor: 'music/index' },
  activity: { anchor: 'activity/index' },
}

const roots: Record<string, { name: string; title: string }> = {
  '(home)': { name: 'index', title: 'Home' },
  '(explore)': { name: 'explore/index', title: 'Explore' },
  '(library)': { name: 'library/index', title: 'Library' },
  '(music)': { name: 'music/index', title: 'Music' },
  '(activity)': { name: 'activity/index', title: 'Activity' },
}

const artworkPages = ['movies/[id]', 'tv/[id]', 'tv/[id]/episode/[episodeId]', 'music/albums/[id]', 'explore/[type]/[tmdbId]']

// Detail screens name themselves with <Stack.Screen options={{ title }} /> once their data loads. A tab's root draws its own title.
export default function TabStack({ segment }: { segment: string }) {
  const root = roots[segment]
  const { left, right } = useSafeAreaInsets()
  // The music bar sits under the stack rather than over it, so every screen's content ends above it. The sides stay clear of a
  // camera cut-out, as usePageSize counts on.
  return (
    <View style={[styles.tab, { paddingLeft: left, paddingRight: right }]}>
      <Stack screenOptions={stackOptions}>
        <Stack.Screen name={root.name} options={{ title: root.title, headerShown: false }} />
        {artworkPages.map((name) => (
          <Stack.Screen key={name} name={name} options={floatingHeader} />
        ))}
        <Stack.Screen name="downloads/index" options={{ title: 'Downloads' }} />
        <Stack.Screen name="calendar/index" options={{ title: 'Calendar' }} />
        <Stack.Screen name="requests/index" options={{ title: 'Requests' }} />
      </Stack>
      <MusicBar />
    </View>
  )
}

const styles = StyleSheet.create({ tab: { flex: 1, backgroundColor: colors.background } })
