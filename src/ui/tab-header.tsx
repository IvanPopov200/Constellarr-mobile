import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { space } from '@/theme/tokens'
import { Text } from '@/ui/text'

// A tab's title with its round buttons, in place of a native bar.
export function TabHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <View style={styles.header}>
      {typeof title === 'string' ? (
        <Text variant="pageTitle" accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={1.4} style={styles.title}>
          {title}
        </Text>
      ) : (
        <View style={styles.title}>{title}</View>
      )}
      {children}
    </View>
  )
}

// Two or three titles side by side, where the chosen one names the page and the others lead to theirs.
export function TitleSwitch<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  return (
    <View style={styles.switch} accessibilityRole="tablist">
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable key={option.value} accessibilityRole="tab" accessibilityState={{ selected }} hitSlop={8} onPress={() => onChange(option.value)} style={({ pressed }) => pressed && styles.pressed}>
            <Text variant="pageTitle" tone={selected ? 'foreground' : 'faintForeground'} numberOfLines={1} maxFontSizeMultiplier={1.4} style={!selected && styles.other}>
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  header: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1, minWidth: 0 },
  switch: { flexDirection: 'row', alignItems: 'baseline', gap: space.lg },
  other: { opacity: 0.85 },
  pressed: { opacity: 0.6 },
})
