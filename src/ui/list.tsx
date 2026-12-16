import { useRouter, type Href } from 'expo-router'
import { Children, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { Icon } from '@/ui/icon'
import { Text } from '@/ui/text'

// Grouped rows in one rounded container, separated by hairlines.
export function List({ children }: { children: ReactNode }) {
  return (
    <View style={styles.list}>
      {Children.toArray(children).map((child, index) => (
        <View key={index} style={index > 0 && styles.separator}>
          {child}
        </View>
      ))}
    </View>
  )
}

type RowProps = {
  title: string
  // A string is truncated with the title; pass a node such as a StatusLabel to lay it out yourself.
  subtitle?: ReactNode
  leading?: ReactNode
  trailing?: ReactNode
  // wrap lets alerts and failures be read in full instead of truncating to one line.
  wrap?: boolean
  chevron?: boolean
  tone?: 'foreground' | 'destructive'
  href?: Href
  onPress?: () => void
  disabled?: boolean
}

// One row: optional leading media, a title over a secondary line, and trailing detail; href or onPress make it pressable.
export function ListRow({ title, subtitle, leading, trailing, wrap = false, chevron = false, tone = 'foreground', href, onPress, disabled }: RowProps) {
  const router = useRouter()
  const lines = wrap ? undefined : 1
  const content = (
    <>
      {leading}
      <View style={styles.body}>
        <Text numberOfLines={lines} tone={tone} style={styles.title}>
          {title}
        </Text>
        {typeof subtitle === 'string' ? (
          <Text variant="label" tone="mutedForeground" numberOfLines={lines}>
            {subtitle}
          </Text>
        ) : (
          subtitle
        )}
      </View>
      {trailing}
      {chevron && <Icon ios="chevron.right" android="chevron_right" size={14} tone="faintForeground" />}
    </>
  )
  // Static rows use a View so trailing buttons stay accessible instead of being swallowed by a disabled Pressable.
  if (!href && !onPress) return <View style={[styles.row, disabled && styles.disabled]}>{content}</View>
  // Not Link asChild: it drops the Pressable's style function, which collapses the row.
  return (
    <Pressable
      onPress={href ? () => router.push(href) : onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && styles.pressed, disabled && styles.disabled]}>
      {content}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.card, borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, overflow: 'hidden' },
  separator: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm + 2 },
  pressed: { backgroundColor: 'rgba(255,255,255,0.06)' },
  disabled: { opacity: 0.4 },
  body: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontWeight: '500' },
})
