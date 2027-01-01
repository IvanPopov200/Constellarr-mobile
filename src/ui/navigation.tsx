import type { ComponentProps } from 'react'
import { useNavigation, useRouter, type Stack } from 'expo-router'

import { colors } from '@/theme/tokens'
import { TopFade } from '@/ui/screen'

type Options = Exclude<ComponentProps<typeof Stack>['screenOptions'], ((...args: never[]) => unknown) | undefined>

// Shared by every stack so headers, back buttons, and backgrounds match across tabs.
export const stackOptions: Options = {
  headerStyle: { backgroundColor: colors.background },
  headerTintColor: colors.foreground,
  headerShadowVisible: false,
  headerLargeTitle: true,
  // On iOS 26 the large title sits in the scrolling content, so an opaque bar would cover it until it collapses.
  headerLargeStyle: { backgroundColor: 'transparent' },
  headerBackButtonDisplayMode: 'minimal',
  contentStyle: { backgroundColor: colors.background },
}

// A page that starts with its own artwork and title: only the back button and its actions float over it (Screen top="floating").
export const floatingHeader: Options = {
  headerTransparent: true,
  headerStyle: { backgroundColor: 'transparent' },
  headerLargeTitle: false,
  headerTitle: '',
  headerBackground: () => <TopFade height="100%" />,
}

// Closes a sheet together with the pages right under it that showed the title just removed; every page of a title carries its id.
export function useLeaveRemoved() {
  const navigation = useNavigation()
  const router = useRouter()
  return (id: string) => {
    const tabs = navigation.getState()?.routes.find((route) => route.name === '(tabs)')?.state
    const pages = tabs?.routes[tabs.index ?? 0].state?.routes ?? []
    const gone = pages.length - 1 - pages.findLastIndex(({ params }) => (params as { id?: string } | undefined)?.id !== id)
    router.back()
    if (gone > 0) router.dismiss(gone)
  }
}
