import { Stack } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { MusicBar } from '@/features/music/mini-player'
import { colors } from '@/theme/tokens'
import { stackOptions } from '@/ui/navigation'

// Each tab's root lives only in its own group; the detail screens here are shared, so they push onto whichever tab opened them.
export const unstable_settings = {
  anchor: 'index',
  explore: { anchor: 'explore/index' },
  library: { anchor: 'library/index' },
  downloads: { anchor: 'downloads/index' },
  more: { anchor: 'more/index' },
}

const roots: Record<string, { name: string; title: string }> = {
  '(home)': { name: 'index', title: 'Home' },
  '(explore)': { name: 'explore/index', title: 'Explore' },
  '(library)': { name: 'library/index', title: 'Library' },
  '(downloads)': { name: 'downloads/index', title: 'Downloads' },
  '(more)': { name: 'more/index', title: 'More' },
}

// Detail screens name themselves with <Stack.Screen options={{ title }} /> once their data loads.
export default function TabStack({ segment }: { segment: string }) {
  const root = roots[segment]
  // The music bar sits under the stack rather than over it, so every screen's content ends above it.
  return (
    <View style={styles.tab}>
      <Stack screenOptions={stackOptions}>
        <Stack.Screen name={root.name} options={{ title: root.title }} />
        <Stack.Screen name="calendar/index" options={{ title: 'Calendar' }} />
        <Stack.Screen name="requests/index" options={{ title: 'Requests' }} />
      </Stack>
      <MusicBar />
    </View>
  )
}

const styles = StyleSheet.create({ tab: { flex: 1, backgroundColor: colors.background } })
