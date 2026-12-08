import { useState, type ReactNode } from 'react'
import { RefreshControl, ScrollView, StyleSheet } from 'react-native'

import { colors, space } from '@/theme/tokens'

// Every pushed or tabbed screen scrolls under the native bars and lets the system inset its content.
// onRefresh adds pull to refresh, e.g. onRefresh={query.refetch}; the spinner shows only for a pull, not for polling.
export function Screen({ children, onRefresh, bleedTop = false }: { children: ReactNode; onRefresh?: () => Promise<unknown>; bleedTop?: boolean }) {
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    await onRefresh?.().catch(() => undefined)
    setRefreshing(false)
  }
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, bleedTop && styles.bleedTop]}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.mutedForeground} /> : undefined}>
      {children}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl, gap: space.xl },
  bleedTop: { paddingTop: 0 },
})
