import { Text as NativeText, type TextProps } from 'react-native'

import { colors, type, type ColorToken, type TypeToken } from '@/theme/tokens'

export function Text({ variant = 'body', tone = 'foreground', style, ...props }: TextProps & { variant?: TypeToken; tone?: ColorToken }) {
  return <NativeText {...props} style={[type[variant], { color: colors[tone] }, style]} />
}
