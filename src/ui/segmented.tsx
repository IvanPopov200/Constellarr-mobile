import { Pressable, StyleSheet, View } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { Text } from '@/ui/text'

type Option<T extends string> = { value: T; label: string; count?: number }

// Filled pill control for view modes and quick filters; counts are tabular figures beside the label.
export function Segmented<T extends string>({ options, value, onChange }: { options: Option<T>[]; value: T; onChange: (value: T) => void }) {
  return (
    <View style={styles.track} accessibilityRole="tablist">
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [styles.segment, selected && styles.selected, pressed && !selected && styles.pressed]}>
            <Text variant="label" numberOfLines={1} tone={selected ? 'foreground' : 'mutedForeground'} style={styles.label}>
              {option.label}
              {option.count !== undefined && (
                <Text variant="label" tone={selected ? 'mutedForeground' : 'faintForeground'} style={styles.count}>{`  ${option.count}`}</Text>
              )}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  segment: { flex: 1, minHeight: 34, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.full },
  selected: {
    backgroundColor: colors.accent,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  pressed: { opacity: 0.65 },
  label: { fontWeight: '600' },
  count: { fontVariant: ['tabular-nums'] },
})
