import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { Text } from '@/ui/text'

type Props = Omit<PressableProps, 'children' | 'style'> & { label: string; variant?: 'primary' | 'outline'; busy?: boolean }

// One primary action per screen; busy keeps the width and hides the label under a spinner.
export function Button({ label, variant = 'primary', busy = false, disabled, ...props }: Props) {
  const primary = variant === 'primary'
  return (
    <Pressable
      // Without a label, Android leaves "busy" as the button's spoken name after the spinner goes.
      accessibilityLabel={label}
      {...props}
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: disabled ?? false }}
      disabled={disabled || busy}
      style={({ pressed }) => [styles.base, primary ? styles.primary : styles.outline, pressed && styles.pressed, disabled && styles.disabled]}>
      <Text variant="section" tone={primary ? 'primaryForeground' : 'foreground'} style={busy && styles.hidden}>
        {label}
      </Text>
      {busy && (
        <View style={StyleSheet.absoluteFill}>
          <ActivityIndicator style={styles.spinner} color={primary ? colors.primaryForeground : colors.foreground} />
        </View>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: { minHeight: 48, paddingHorizontal: space.lg, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  primary: { backgroundColor: colors.primary },
  outline: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong },
  pressed: { opacity: 0.7, transform: [{ scale: 0.98 }] },
  disabled: { opacity: 0.4 },
  hidden: { opacity: 0 },
  spinner: { flex: 1 },
})
