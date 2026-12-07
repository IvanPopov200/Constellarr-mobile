import { Stack } from 'expo-router'

import { stackOptions } from '@/ui/navigation'

// Each tab is this same stack anchored at its own root, so a detail screen pushes onto whichever tab opened it.
export const unstable_settings = {
  anchor: 'index',
  library: { anchor: 'library/index' },
  downloads: { anchor: 'downloads/index' },
  calendar: { anchor: 'calendar/index' },
  more: { anchor: 'more/index' },
}

// Detail screens name themselves with <Stack.Screen options={{ title }} /> once their data loads.
export default function TabStack() {
  return (
    <Stack screenOptions={stackOptions}>
      <Stack.Screen name="index" options={{ title: 'Home' }} />
      <Stack.Screen name="library/index" options={{ title: 'Library' }} />
      <Stack.Screen name="downloads/index" options={{ title: 'Downloads' }} />
      <Stack.Screen name="calendar/index" options={{ title: 'Calendar' }} />
      <Stack.Screen name="more/index" options={{ title: 'More' }} />
      <Stack.Screen name="explore/index" options={{ title: 'Explore' }} />
      <Stack.Screen name="requests/index" options={{ title: 'Requests' }} />
    </Stack>
  )
}
