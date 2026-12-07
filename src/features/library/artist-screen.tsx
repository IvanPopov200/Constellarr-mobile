import { Stack } from 'expo-router'

import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

export function ArtistScreen() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Artist' }} />
      <EmptyState title="This artist page is not built yet" note="The albums of one artist." />
    </Screen>
  )
}
