import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { colors, radius, space, type ColorToken } from '@/theme/tokens'
import { Text } from '@/ui/text'

const tones: Record<'info' | 'success' | 'warning' | 'danger', ColorToken> = { info: 'info', success: 'success', warning: 'signal', danger: 'destructive' }

// Small card with a coloured left rule for a note the reader should not miss; danger announces itself.
export function Callout({ tone = 'info', title, children, action }: { tone?: keyof typeof tones; title?: string; children?: ReactNode; action?: ReactNode }) {
  const color = tones[tone]
  return (
    <View style={[styles.callout, { borderLeftColor: colors[color] }]} accessibilityRole={tone === 'danger' ? 'alert' : undefined}>
      <View style={styles.body}>
        {title ? (
          <Text variant="label" tone={color} style={styles.title}>
            {title}
          </Text>
        ) : null}
        {typeof children === 'string' ? (
          <Text variant="label" tone={title ? 'mutedForeground' : color}>
            {children}
          </Text>
        ) : (
          children
        )}
      </View>
      {action}
    </View>
  )
}

const styles = StyleSheet.create({
  callout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm + 2,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderLeftWidth: 2,
    backgroundColor: colors.card,
  },
  body: { flex: 1, gap: 2 },
  title: { fontWeight: '600' },
})
