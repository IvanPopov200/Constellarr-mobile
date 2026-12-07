import { StyleSheet, View } from 'react-native'

import { colors, radius } from '@/theme/tokens'

// Thin bar for a 0–100 percent; orange while active, quiet once paused or finished.
export function ProgressBar({ percent, active = true, label }: { percent: number; active?: boolean; label: string }) {
  const value = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0
  return (
    <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(value) }}>
      <View style={[styles.fill, { width: `${value}%`, backgroundColor: active ? colors.signal : colors.faintForeground }]} />
    </View>
  )
}

const styles = StyleSheet.create({
  track: { height: 3, borderRadius: radius.full, backgroundColor: 'rgba(255,255,255,0.09)', overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.full },
})
