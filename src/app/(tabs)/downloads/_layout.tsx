import { Stack } from 'expo-router'

import { stackOptions } from '@/ui/navigation'

export default function DownloadsLayout() {
  return (
    <Stack screenOptions={stackOptions}>
      <Stack.Screen name="index" options={{ title: 'Downloads' }} />
    </Stack>
  )
}
