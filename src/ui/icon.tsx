import { SymbolView, type SymbolViewProps } from 'expo-symbols'

import { colors, type ColorToken } from '@/theme/tokens'

type Names = Exclude<SymbolViewProps['name'], string>

// SF Symbols on iOS, Material Symbols on Android; name both, since a missing name renders nothing.
export function Icon({ ios, android, size = 16, tone = 'foreground' }: { ios: NonNullable<Names['ios']>; android: NonNullable<Names['android']>; size?: number; tone?: ColorToken }) {
  return <SymbolView name={{ ios, android, web: android }} size={size} tintColor={colors[tone]} />
}
