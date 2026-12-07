import { StyleSheet, View } from 'react-native'

import { Text } from '@/ui/text'

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((word) => /\p{L}|\d/u.test(word[0] ?? ''))
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('') || '?'

// Initials in a circle for people and artists, as in the web app; the letters scale with the circle.
export function Avatar({ name, size }: { name: string; size: number }) {
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text tone="mutedForeground" style={{ fontSize: size * 0.36, lineHeight: size * 0.44, fontWeight: '600' }}>
        {initials(name)}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(245,245,247,0.08)' },
})
