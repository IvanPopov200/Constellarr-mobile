import type { ComponentProps, ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native'

import { colors, radius } from '@/theme/tokens'
import { Icon } from '@/ui/icon'

type IconProps = ComponentProps<typeof Icon>

// A round button beside a tab's title or over its artwork: a symbol, or children such as an avatar. on marks one that is in effect.
export function RoundButton({
  label,
  ios,
  android,
  busy = false,
  on = false,
  children,
  onPress,
}: { label: string; busy?: boolean; on?: boolean; onPress: () => void } & (Pick<IconProps, 'ios' | 'android'> & { children?: undefined } | { ios?: undefined; android?: undefined; children: ReactNode })) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, selected: on }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, on && styles.on, pressed && styles.pressed]}>
      {busy ? <ActivityIndicator size="small" color={colors.foreground} /> : ios && android ? <Icon ios={ios} android={android} size={19} tone={on ? 'primaryForeground' : 'foreground'} /> : children}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(34,34,37,0.78)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  on: { backgroundColor: colors.primary },
  pressed: { opacity: 0.7, transform: [{ scale: 0.94 }] },
})
