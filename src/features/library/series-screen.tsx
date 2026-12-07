import { Stack } from 'expo-router'

import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

export function SeriesScreen() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Series' }} />
      <EmptyState title="This series page is not built yet" note="Seasons, monitoring, and files for one series." />
    </Screen>
  )
}
