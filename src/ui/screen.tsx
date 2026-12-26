import { HeaderHeightContext } from 'expo-router/react-navigation'
import { use, useState, type ReactNode } from 'react'
import { Platform, RefreshControl, ScrollView, StyleSheet, View, type DimensionValue } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { colors, space } from '@/theme/tokens'

// What is above a page: a native bar; nothing, for a tab's root, which draws its own title; or a bar whose buttons float over it.
export type Top = 'bar' | 'none' | 'floating'

const useHeaderHeight = () => use(HeaderHeightContext) ?? 0

// Room a page leaves above its content. iOS insets the first scroll view under every kind of bar by itself; Android only under a solid one.
export function useTopInset(top: Top) {
  const bar = useHeaderHeight()
  const { top: status } = useSafeAreaInsets()
  return Platform.OS === 'ios' || top === 'bar' ? 0 : top === 'none' ? status : bar
}

// The margin that lifts artwork to the top of the screen, against the inset iOS adds.
export function useBleed() {
  const bar = useHeaderHeight()
  const { top: status } = useSafeAreaInsets()
  return Platform.OS === 'ios' ? { marginTop: -(bar || status) } : undefined
}

// Keeps the clock and floating buttons legible over whatever scrolls under them.
export function TopFade({ height }: { height?: DimensionValue }) {
  const { top } = useSafeAreaInsets()
  return <View pointerEvents="none" style={[styles.fade, { height: height ?? top }]} />
}

// Every pushed or tabbed screen scrolls under the native bars and lets the system inset its content.
// onRefresh adds pull to refresh, e.g. onRefresh={query.refetch}; the spinner shows only for a pull, not for polling.
// bleedTop is for a page that starts with artwork, which reaches the top of the screen with useBleed().
export function Screen({ children, onRefresh, bleedTop = false, top = 'bar' }: { children: ReactNode; onRefresh?: () => Promise<unknown>; bleedTop?: boolean; top?: Top }) {
  const [refreshing, setRefreshing] = useState(false)
  const inset = useTopInset(top)
  const refresh = async () => {
    setRefreshing(true)
    await onRefresh?.().catch(() => undefined)
    setRefreshing(false)
  }
  const scroll = (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: bleedTop ? 0 : inset + space.lg }]}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.mutedForeground} progressViewOffset={inset} /> : undefined}>
      {children}
    </ScrollView>
  )
  if (top !== 'none') return scroll
  // The scroll view stays the screen's first descendant, where iOS looks for the one to inset.
  return (
    <View style={styles.screen}>
      {scroll}
      <TopFade />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.xl },
  fade: { position: 'absolute', top: 0, left: 0, right: 0, backgroundImage: 'linear-gradient(180deg, rgba(10,10,11,0.86) 0%, rgba(10,10,11,0) 100%)' },
})
