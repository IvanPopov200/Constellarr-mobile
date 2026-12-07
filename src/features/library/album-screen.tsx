import { Stack } from 'expo-router'

import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

export function AlbumScreen() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Album' }} />
      <EmptyState title="This album page is not built yet" note="Tracks and files of one album." />
    </Screen>
  )
}
