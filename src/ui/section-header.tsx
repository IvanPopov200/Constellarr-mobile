import { useRouter, type Href } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { space } from '@/theme/tokens'
import { Icon } from '@/ui/icon'
import { Text } from '@/ui/text'

// Names the list or rail under it; action is one trailing link such as "See all".
export function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={styles.header}>
      <Text variant="heading" accessibilityRole="header" numberOfLines={1} style={styles.title}>
        {title}
      </Text>
      {action}
    </View>
  )
}

// Trailing navigation link beside a SectionHeader.
export function SectionLink({ label, href, onPress }: { label: string; href?: Href; onPress?: () => void }) {
  const router = useRouter()
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={10}
      onPress={onPress ?? (href ? () => router.push(href) : undefined)}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
      <Text variant="label" tone="mutedForeground" style={styles.linkLabel}>
        {label}
      </Text>
      <Icon ios="chevron.right" android="chevron_right" size={12} tone="faintForeground" />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 28 },
  title: { flex: 1 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  linkLabel: { fontWeight: '600' },
  pressed: { opacity: 0.6 },
})
