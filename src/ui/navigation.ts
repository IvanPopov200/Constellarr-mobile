import type { ComponentProps } from 'react'
import type { Stack } from 'expo-router'

import { colors } from '@/theme/tokens'

// Shared by every stack so headers, back buttons, and backgrounds match across tabs.
export const stackOptions: ComponentProps<typeof Stack>['screenOptions'] = {
  headerStyle: { backgroundColor: colors.background },
  headerTintColor: colors.foreground,
  headerShadowVisible: false,
  headerLargeTitle: true,
  // On iOS 26 the large title sits in the scrolling content, so an opaque bar would cover it until it collapses.
  headerLargeStyle: { backgroundColor: 'transparent' },
  contentStyle: { backgroundColor: colors.background },
}
