import { Stack } from 'expo-router'

import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

export function SeasonScreen() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Season' }} />
      <EmptyState title="This season page is not built yet" note="The episodes of one season." />
    </Screen>
  )
}
