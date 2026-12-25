import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DarkTheme, Stack, ThemeProvider } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'

import { ApiError } from '@/api/client'
import { MusicProvider } from '@/player'
import { LiveProvider } from '@/session/live'
import { SessionProvider, useSession } from '@/session/session'
import { colors } from '@/theme/tokens'

SplashScreen.preventAutoHideAsync()

// One retry for failures that may pass; an answer about credentials, permissions, or a missing item will not change.
const final = new Set(['unauthorized', 'forbidden', 'notFound', 'invalid', 'redirected'])
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: (failures, error) => failures < 1 && !(error instanceof ApiError && final.has(error.kind)) } },
})

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: colors.background, card: colors.background, text: colors.foreground, border: colors.border, primary: colors.foreground },
}

function Routes() {
  const { ready, connection } = useSession()

  useEffect(() => {
    if (ready) SplashScreen.hide()
  }, [ready])

  if (!ready) return null
  const connected = connection !== null
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Protected guard={connected}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="player" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
      </Stack.Protected>
      <Stack.Protected guard={!connected}>
        <Stack.Screen name="connect" />
      </Stack.Protected>
    </Stack>
  )
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <LiveProvider>
          <MusicProvider>
            <ThemeProvider value={theme}>
              <StatusBar style="light" />
              <Routes />
            </ThemeProvider>
          </MusicProvider>
        </LiveProvider>
      </SessionProvider>
    </QueryClientProvider>
  )
}
