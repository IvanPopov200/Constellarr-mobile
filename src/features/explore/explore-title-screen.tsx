import { Stack } from 'expo-router'

import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

export function ExploreTitleScreen() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Title' }} />
      <EmptyState title="This title page is not built yet" note="Details for a title, with Add or Request when it is not in the library." />
    </Screen>
  )
}
