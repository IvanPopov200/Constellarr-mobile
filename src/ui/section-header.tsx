import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { space } from '@/theme/tokens'
import { Text } from '@/ui/text'

// Names the list or rail under it; action is one trailing link such as "See all".
export function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={styles.header}>
      <Text variant="section" accessibilityRole="header" numberOfLines={1} style={styles.title}>
        {title}
      </Text>
      {action}
    </View>
  )
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 28 },
  title: { flex: 1 },
})
