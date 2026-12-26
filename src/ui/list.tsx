import { useRouter, type Href } from 'expo-router'
import { Children, createContext, use, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { Icon } from '@/ui/icon'
import { Text } from '@/ui/text'

// A list's surface, which a sheet makes lighter to stand out from its own.
export const ListSurface = createContext<string>(colors.card)

// Grouped rows in one rounded container, separated by hairlines; plain lays them straight on the page, edge to edge.
export function List({ plain = false, children }: { plain?: boolean; children: ReactNode }) {
  const surface = use(ListSurface)
  return (
    <View style={plain ? styles.plain : [styles.list, { backgroundColor: surface }]}>
      {Children.toArray(children).map((child, index) => (
        <View key={index} style={index > 0 && styles.separator}>
          {child}
        </View>
      ))}
    </View>
  )
}

// One row of a List drawn by a FlatList, for lists too long to mount at once: index and count give it its corners and hairline.
export function ListItem({ index, count, children }: { index: number; count: number; children: ReactNode }) {
  return <View style={[styles.item, index > 0 && styles.separator, index === 0 && styles.first, index === count - 1 && styles.last]}>{children}</View>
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
  // A control of its own after trailing, such as a song's Menu, kept outside the row's button so screen readers reach both.
  menu?: ReactNode
  // What a screen reader says the row is doing, such as Playing, which leading or trailing only show.
  status?: string
}

// One row: optional leading media, a title over a secondary line, and trailing detail; href or onPress make it pressable.
export function ListRow({ title, subtitle, leading, trailing, wrap = false, chevron = false, tone = 'foreground', href, onPress, disabled, menu, status }: RowProps) {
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
  if (!href && !onPress) {
    return (
      <View style={[styles.row, disabled && styles.disabled]}>
        {content}
        {menu}
      </View>
    )
  }
  // Not Link asChild: it drops the Pressable's style function, which collapses the row.
  const row = (
    <Pressable
      onPress={href ? () => router.push(href) : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityValue={status === undefined ? undefined : { text: status }}
      style={({ pressed }) => [styles.row, menu !== undefined && styles.beforeMenu, pressed && styles.pressed, disabled && styles.disabled]}>
      {content}
    </Pressable>
  )
  if (menu === undefined) return row
  return (
    <View style={styles.withMenu}>
      {row}
      <View style={styles.menu}>{menu}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  plain: { marginHorizontal: -space.lg },
  list: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, overflow: 'hidden' },
  separator: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  item: { backgroundColor: colors.card, borderLeftWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: colors.border, overflow: 'hidden' },
  first: { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  last: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: radius.xl, borderBottomRightRadius: radius.xl },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm + 2 },
  pressed: { backgroundColor: 'rgba(255,255,255,0.06)' },
  withMenu: { flexDirection: 'row', alignItems: 'center' },
  beforeMenu: { flex: 1, paddingRight: space.md },
  menu: { paddingRight: space.lg },
  disabled: { opacity: 0.4 },
  body: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontWeight: '500' },
})
