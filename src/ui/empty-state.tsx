import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { space } from '@/theme/tokens'
import { Text } from '@/ui/text'

// Left-aligned: one line, one sentence, at most one action.
export function EmptyState({ title, note, action }: { title: string; note?: string; action?: ReactNode }) {
  return (
    <View style={styles.state}>
      <Text variant="heading">{title}</Text>
      {note ? <Text tone="mutedForeground">{note}</Text> : null}
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  state: { gap: space.sm, alignItems: 'flex-start' },
  action: { paddingTop: space.xs },
})
