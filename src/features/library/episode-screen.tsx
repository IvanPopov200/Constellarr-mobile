import { Stack } from 'expo-router'

import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

export function EpisodeScreen() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Episode' }} />
      <EmptyState title="This episode page is not built yet" note="Files, subtitles, and playback for one episode." />
    </Screen>
  )
}
