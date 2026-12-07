import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { Text } from '@/ui/text'

// The label sits above the field and any problem sits under it, beside the control it explains.
export function TextField({ label, error, style, ...props }: TextInputProps & { label: string; error?: string }) {
  return (
    <View style={styles.field}>
      <Text variant="label" tone="mutedForeground">
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={colors.faintForeground}
        selectionColor={colors.foreground}
        {...props}
        style={[styles.input, error ? styles.invalid : null, style]}
      />
      {error ? (
        <Text variant="label" tone="destructive">
          {error}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  field: { gap: space.xs },
  input: {
    minHeight: 48,
    paddingHorizontal: space.md,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.input,
    backgroundColor: colors.inset,
    color: colors.foreground,
    fontSize: 16,
  },
  invalid: { borderColor: colors.destructive },
})
