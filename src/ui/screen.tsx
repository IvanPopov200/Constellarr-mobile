import type { ReactNode } from 'react'
import { ScrollView, StyleSheet } from 'react-native'

import { colors, space } from '@/theme/tokens'

// Every pushed or tabbed screen scrolls under the native bars and lets the system inset its content.
export function Screen({ children }: { children: ReactNode }) {
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, gap: space.lg },
})
