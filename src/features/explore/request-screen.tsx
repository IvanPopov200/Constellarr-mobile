import { Stack } from 'expo-router'

import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

export function RequestScreen() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Request' }} />
      <EmptyState title="This request is not built yet" note="What was asked for, by whom, and its state." />
    </Screen>
  )
}
