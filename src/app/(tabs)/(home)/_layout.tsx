import { Stack } from 'expo-router'

import { stackOptions } from '@/ui/navigation'

export default function HomeLayout() {
  return (
    <Stack screenOptions={stackOptions}>
      <Stack.Screen name="index" options={{ title: 'Home' }} />
    </Stack>
  )
}
