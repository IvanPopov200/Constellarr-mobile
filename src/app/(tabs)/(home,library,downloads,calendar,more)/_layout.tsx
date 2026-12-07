import { Stack } from 'expo-router'

import { stackOptions } from '@/ui/navigation'

// Each tab's root lives only in its own group; the detail screens here are shared, so they push onto whichever tab opened them.
export const unstable_settings = {
  anchor: 'index',
  library: { anchor: 'library/index' },
  downloads: { anchor: 'downloads/index' },
  calendar: { anchor: 'calendar/index' },
  more: { anchor: 'more/index' },
}

const roots: Record<string, { name: string, title: string }> = {
  '(home)': { name: 'index', title: 'Home' },
  '(library)': { name: 'library/index', title: 'Library' },
  '(downloads)': { name: 'downloads/index', title: 'Downloads' },
  '(calendar)': { name: 'calendar/index', title: 'Calendar' },
  '(more)': { name: 'more/index', title: 'More' },
}

// Detail screens name themselves with <Stack.Screen options={{ title }} /> once their data loads.
export default function TabStack({ segment }: { segment: string }) {
  const root = roots[segment]
  return (
    <Stack screenOptions={stackOptions}>
      <Stack.Screen name={root.name} options={{ title: root.title }} />
      <Stack.Screen name="explore/index" options={{ title: 'Explore' }} />
      <Stack.Screen name="requests/index" options={{ title: 'Requests' }} />
    </Stack>
  )
}
