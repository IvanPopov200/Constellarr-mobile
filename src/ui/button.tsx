import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { Text } from '@/ui/text'

type Props = Omit<PressableProps, 'children' | 'style'> & {
  label: string
  variant?: 'primary' | 'outline' | 'glass'
  size?: 'md' | 'sm'
  pill?: boolean
  icon?: ReactNode
  busy?: boolean
}

// One primary action per screen; busy keeps the width and hides the label under a spinner.
export function Button({ label, variant = 'primary', size = 'md', pill = false, icon, busy = false, disabled, ...props }: Props) {
  const primary = variant === 'primary'
  return (
    <Pressable
      // Without a label, Android leaves "busy" as the button's spoken name after the spinner goes.
      accessibilityLabel={label}
      {...props}
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: disabled ?? false }}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.base,
        size === 'sm' && styles.small,
        pill && styles.pill,
        primary ? styles.primary : variant === 'glass' ? styles.glass : styles.outline,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}>
      <View style={[styles.content, busy && styles.hidden]}>
        {icon}
        <Text variant="section" tone={primary ? 'primaryForeground' : 'foreground'}>
          {label}
        </Text>
      </View>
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
  small: { minHeight: 40, paddingHorizontal: space.md + 2 },
  pill: { borderRadius: radius.full },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  primary: { backgroundColor: colors.primary },
  outline: { borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: 'rgba(255,255,255,0.03)' },
  glass: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', backgroundColor: 'rgba(28,28,30,0.78)' },
  pressed: { opacity: 0.78, transform: [{ scale: 0.97 }] },
  disabled: { opacity: 0.4 },
  hidden: { opacity: 0 },
  spinner: { flex: 1 },
})
