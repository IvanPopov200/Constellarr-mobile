import { useState } from 'react'
import { StyleSheet, View, type GestureResponderEvent } from 'react-native'

import { formatTime } from '@/features/player/time'
import { colors, radius, space } from '@/theme/tokens'
import { Text } from '@/ui/text'

type Props = { position: number; duration: number; onScrub: (scrubbing: boolean) => void; onSeek: (seconds: number) => void }

// Dragging moves only the thumb and the clock; the film seeks once, where the finger lifts.
export function SeekBar({ position, duration, onScrub, onSeek }: Props) {
  const [width, setWidth] = useState(0)
  const [scrub, setScrub] = useState<number | null>(null)
  const at = ({ nativeEvent }: GestureResponderEvent) => (width > 0 ? Math.min(Math.max(nativeEvent.locationX / width, 0), 1) * duration : 0)
  const shown = scrub ?? position
  const percent = `${duration > 0 ? Math.min(shown / duration, 1) * 100 : 0}%` as const
  const end = () => {
    setScrub(null)
    onScrub(false)
  }

  return (
    <View style={styles.row}>
      <Text variant="label" style={styles.time}>
        {formatTime(shown)}
      </Text>
      <View
        style={styles.track}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => duration > 0}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => {
          onScrub(true)
          setScrub(at(event))
        }}
        onResponderMove={(event) => setScrub(at(event))}
        onResponderRelease={(event) => {
          onSeek(at(event))
          end()
        }}
        onResponderTerminate={end}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Position"
        accessibilityValue={{ text: `${formatTime(shown)} of ${formatTime(duration)}` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) => onSeek(position + (nativeEvent.actionName === 'increment' ? 10 : -10))}>
        {/* Only the track takes touches, so locationX is always measured from its left edge. */}
        <View style={styles.rail} pointerEvents="none">
          <View style={[styles.fill, { width: percent }]} />
        </View>
        <View style={[styles.thumb, { left: percent }, scrub !== null && styles.thumbActive]} pointerEvents="none" />
      </View>
      <Text variant="label" style={styles.time}>
        {duration > 0 ? formatTime(duration) : '–:––'}
      </Text>
    </View>
  )
}

const thumb = 14

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  time: { minWidth: 56, textAlign: 'center', fontVariant: ['tabular-nums'] },
  track: { flex: 1, height: 44, justifyContent: 'center' },
  rail: { height: 4, borderRadius: radius.full, backgroundColor: colors.borderStrong, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.foreground },
  thumb: { position: 'absolute', width: thumb, height: thumb, marginLeft: -thumb / 2, borderRadius: radius.full, backgroundColor: colors.foreground },
  thumbActive: { transform: [{ scale: 1.4 }] },
})
