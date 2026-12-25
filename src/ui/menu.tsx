import { useState, type ReactNode } from 'react'
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native'
import { initialWindowMetrics } from 'react-native-safe-area-context'

import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { Text } from '@/ui/text'

// The sheet covers the tab bar, which a screen's own insets include and the window's do not.
const bottom = initialWindowMetrics?.insets.bottom ?? 0

export type MenuItem = { label: string; onPress: () => void; destructive?: boolean }

// Secondary actions behind an ellipsis, in a sheet from the bottom of the screen; title names what they act on. action sits beside
// the title, the place for a song's favourite button; it gets close, whose then runs once the sheet has gone, so it can open a
// sheet of its own, which iOS will not show over this one.
export function Menu({ title, items, action }: { title: string; items: MenuItem[]; action?: (close: (then?: () => void) => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const [after, setAfter] = useState<{ then: () => void }>()
  const dismissed = () => {
    setAfter(undefined)
    after?.then()
  }
  const close = (then?: () => void) => {
    setOpen(false)
    // Only iOS tells when a modal has finished going.
    if (then && Platform.OS !== 'ios') then()
    else if (then) setAfter({ then })
  }
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`More for ${title}`} hitSlop={12} onPress={() => setOpen(true)} style={({ pressed }) => pressed && styles.pressed}>
        <Icon ios="ellipsis" android="more_horiz" size={16} tone="mutedForeground" />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => close()} onDismiss={dismissed}>
        <Pressable accessibilityLabel="Close" style={styles.backdrop} onPress={() => close()} />
        <View style={[styles.sheet, { paddingBottom: bottom + space.lg }]}>
          <View style={styles.header}>
            <Text variant="section" numberOfLines={1} style={styles.title}>
              {title}
            </Text>
            {action?.(close)}
          </View>
          <List>
            {items.map((item) => (
              <ListRow
                key={item.label}
                title={item.label}
                tone={item.destructive ? 'destructive' : 'foreground'}
                onPress={() => {
                  close()
                  item.onPress()
                }}
              />
            ))}
          </List>
          <Button label="Cancel" variant="outline" onPress={() => close()} />
        </View>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.6 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  title: { flex: 1 },
  sheet: { gap: space.md, padding: space.lg, backgroundColor: colors.raised, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
})
