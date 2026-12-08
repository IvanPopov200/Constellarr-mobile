import { StyleSheet, View } from 'react-native'

import { colors, radius } from '@/theme/tokens'

// Thin bar for a 0–100 percent; orange while active, quiet once paused or finished.
// flush removes rounding and boosts track contrast for bars overlaid along the bottom of artwork.
export function ProgressBar({ percent, active = true, flush = false, label }: { percent: number; active?: boolean; flush?: boolean; label: string }) {
  const value = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0
  return (
    <View
      style={[styles.track, flush && styles.flushTrack]}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value) }}>
      <View style={[styles.fill, flush && styles.flushFill, { width: `${value}%`, backgroundColor: active ? colors.signal : colors.foreground }]} />
    </View>
  )
}

const styles = StyleSheet.create({
  track: { height: 3, borderRadius: radius.full, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  flushTrack: { height: 3.5, borderRadius: 0, backgroundColor: 'rgba(255,255,255,0.22)' },
  fill: { height: '100%', borderRadius: radius.full },
  flushFill: { borderRadius: 0 },
})
