import { Stack } from 'expo-router'

import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

export function MovieScreen() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Movie' }} />
      <EmptyState title="This movie page is not built yet" note="Artwork, files, history, and playback for one movie." />
    </Screen>
  )
}
