import { useEffect, useState } from 'react'
import { StyleSheet, View, type GestureResponderEvent } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { formatClock } from '@/ui/format'
import { Text } from '@/ui/text'

type Props = { position: number; duration: number; onScrub?: (scrubbing: boolean) => void; onSeek: (seconds: number) => void; note?: string }

// Within this many seconds of a seek's target the engine has caught up; one that never does is let go after giveUp.
const near = 1.5
const giveUp = 3000

// What the clock shows after a seek: the target, until the engine reports a position near it or gives no sign for a while.
export function useSeekTarget(position: number) {
  const [target, setTarget] = useState<number | null>(null)
  // Caught up, the target goes for good, so a later report far from it is the engine moving on.
  if (target !== null && Math.abs(position - target) < near) setTarget(null)
  useEffect(() => {
    if (target === null) return
    const timer = setTimeout(() => setTarget(null), giveUp)
    return () => clearTimeout(timer)
  }, [target])
  return [target ?? position, setTarget] as const
}

// Dragging moves only the thumb and the clock; the engine seeks once, where the finger lifts. With a note the
// times go under the bar, on either side of it, and the right one counts down.
export function SeekBar({ position, duration, onScrub, onSeek, note }: Props) {
  const [width, setWidth] = useState(0)
  const [scrub, setScrub] = useState<number | null>(null)
  const [settled, setTarget] = useSeekTarget(position)
  const at = ({ nativeEvent }: GestureResponderEvent) => (width > 0 ? Math.min(Math.max(nativeEvent.locationX / width, 0), 1) * duration : 0)
  const shown = scrub ?? settled
  const percent = `${duration > 0 ? Math.min(shown / duration, 1) * 100 : 0}%` as const
  const seek = (seconds: number) => {
    const to = Math.min(Math.max(seconds, 0), duration)
    setTarget(to)
    onSeek(to)
  }
  const end = () => {
    setScrub(null)
    onScrub?.(false)
  }

  const past = (
    <Text variant="label" style={[styles.time, note !== undefined && styles.first]} maxFontSizeMultiplier={2}>
      {formatClock(shown)}
    </Text>
  )
  const rest = (
    <Text variant="label" style={[styles.time, note !== undefined && styles.last]} maxFontSizeMultiplier={2}>
      {duration <= 0 ? '–:––' : note === undefined ? formatClock(duration) : `−${formatClock(duration - shown)}`}
    </Text>
  )
  const track = (
    <View
      style={[styles.track, note === undefined && styles.grow]}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => duration > 0}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => {
        onScrub?.(true)
        setScrub(at(event))
      }}
      onResponderMove={(event) => setScrub(at(event))}
      onResponderRelease={(event) => {
        seek(at(event))
        end()
      }}
      onResponderTerminate={end}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Position"
      accessibilityValue={{ text: `${formatClock(shown)} of ${formatClock(duration)}` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => seek(shown + (nativeEvent.actionName === 'increment' ? 10 : -10))}>
      {/* Only the track takes touches, so locationX is always measured from its left edge. */}
      <View style={styles.rail} pointerEvents="none">
        <View style={[styles.fill, { width: percent }]} />
      </View>
      <View style={[styles.thumb, { left: percent }, scrub !== null && styles.thumbActive]} pointerEvents="none" />
    </View>
  )
  if (note === undefined)
    return (
      <View style={styles.row}>
        {past}
        {track}
        {rest}
      </View>
    )
  return (
    <View>
      {track}
      <View style={styles.times}>
        {past}
        <Text variant="label" tone="mutedForeground" style={styles.note}>
          {note}
        </Text>
        {rest}
      </View>
    </View>
  )
}

const thumb = 14

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  time: { minWidth: 56, textAlign: 'center', fontVariant: ['tabular-nums'] },
  first: { textAlign: 'left' },
  last: { textAlign: 'right' },
  times: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, marginTop: -space.sm },
  note: { flex: 1, textAlign: 'center' },
  grow: { flex: 1 },
  track: { height: 44, justifyContent: 'center' },
  rail: { height: 4, borderRadius: radius.full, backgroundColor: colors.borderStrong, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.foreground },
  thumb: { position: 'absolute', width: thumb, height: thumb, marginLeft: -thumb / 2, borderRadius: radius.full, backgroundColor: colors.foreground },
  thumbActive: { transform: [{ scale: 1.4 }] },
})
