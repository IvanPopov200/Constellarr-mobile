import type { ComponentProps } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, type AccessibilityState } from 'react-native'

import { useMusic } from '@/player'
import { colors, radius } from '@/theme/tokens'
import { Icon } from '@/ui/icon'

type IconProps = ComponentProps<typeof Icon>

// A round button holding one symbol; size is the symbol's, the target is never smaller than 44 points.
export function IconButton({
  label,
  ios,
  android,
  size = 20,
  tone = 'foreground',
  state,
  value,
  filled = false,
  busy = false,
  onPress,
}: Pick<IconProps, 'ios' | 'android' | 'tone'> & {
  label: string
  size?: number
  state?: AccessibilityState
  value?: string
  filled?: boolean
  busy?: boolean
  onPress: () => void
}) {
  const box = Math.max(44, size * 1.8)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ ...state, busy }}
      accessibilityValue={value ? { text: value } : undefined}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { width: box, height: box }, state?.selected && styles.selected, filled && styles.filled, pressed && styles.pressed]}>
      {busy ? (
        <ActivityIndicator color={filled ? colors.primaryForeground : colors.foreground} />
      ) : (
        <Icon ios={ios} android={android} size={size} tone={filled ? 'primaryForeground' : tone} />
      )}
    </Pressable>
  )
}

// Play and pause in one place; while the engine buffers it says so and still pauses.
export function PlayPause({ size = 22, filled = false }: { size?: number; filled?: boolean }) {
  const { state, toggle } = useMusic()
  const going = state === 'playing' || state === 'buffering'
  return (
    <IconButton
      label={going ? 'Pause' : 'Play'}
      ios={going ? 'pause.fill' : 'play.fill'}
      android={going ? 'pause' : 'play_arrow'}
      size={size}
      filled={filled}
      busy={state === 'buffering'}
      onPress={() => void toggle()}
    />
  )
}

const styles = StyleSheet.create({
  button: { borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  selected: { backgroundColor: colors.secondary },
  filled: { backgroundColor: colors.primary },
  pressed: { opacity: 0.6 },
})
