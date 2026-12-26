import type { ComponentProps } from 'react'
import type { Stack } from 'expo-router'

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
