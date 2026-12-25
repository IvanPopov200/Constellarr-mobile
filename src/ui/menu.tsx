import { useState, type ReactNode } from 'react'
import { Modal, Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { Text } from '@/ui/text'

export type MenuItem = { label: string; onPress: () => void; destructive?: boolean }

// Secondary actions behind an ellipsis, in a sheet from the bottom of the screen; title names what they act on. action sits beside
// the title, the place for a song's favourite button.
export function Menu({ title, items, action }: { title: string; items: MenuItem[]; action?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const { bottom } = useSafeAreaInsets()
  const close = () => setOpen(false)
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`More for ${title}`} hitSlop={12} onPress={() => setOpen(true)} style={({ pressed }) => pressed && styles.pressed}>
        <Icon ios="ellipsis" android="more_horiz" size={16} tone="mutedForeground" />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
        <Pressable accessibilityLabel="Close" style={styles.backdrop} onPress={close} />
        <View style={[styles.sheet, { paddingBottom: bottom + space.lg }]}>
          <View style={styles.header}>
            <Text variant="section" numberOfLines={1} style={styles.title}>
              {title}
            </Text>
            {action}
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
          <Button label="Cancel" variant="outline" onPress={close} />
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
