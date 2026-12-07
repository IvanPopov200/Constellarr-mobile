import { StyleSheet, View } from 'react-native'

import { colors, space, type ColorToken } from '@/theme/tokens'
import { formatDate } from '@/ui/format'
import { Pulse } from '@/ui/pulse'
import { Text } from '@/ui/text'

export type Tone = 'neutral' | 'faint' | 'signal' | 'info' | 'success' | 'destructive'

// One state from the status vocabulary in Constellarr/docs/DESIGN.md.
export type Status = { label: string; tone: Tone; live?: boolean }

export const toneColor: Record<Tone, ColorToken> = {
  neutral: 'mutedForeground',
  faint: 'faintForeground',
  signal: 'signal',
  info: 'info',
  success: 'success',
  destructive: 'destructive',
}

// The vocabulary for movies, series, episodes, and albums; build every status from these so words and tones never drift.
export const statuses = {
  downloaded: { label: 'Downloaded', tone: 'neutral' },
  missing: { label: 'Missing', tone: 'signal' },
  comingSoon: (date?: string | null): Status => ({ label: date ? `Coming soon · ${formatDate(date)}` : 'Coming soon', tone: 'neutral' }),
  downloading: (percent?: number | null): Status => ({ label: percent == null || !Number.isFinite(percent) ? 'Downloading' : `Downloading ${Math.floor(percent)}%`, tone: 'signal', live: true }),
  importing: { label: 'Importing', tone: 'signal', live: true },
  paused: { label: 'Paused', tone: 'neutral' },
  upgradeWanted: { label: 'Upgrade wanted', tone: 'info' },
  unmonitored: { label: 'Unmonitored', tone: 'faint' },
  failed: (reason?: string | null): Status => ({ label: reason ? `Failed — ${reason}` : 'Failed', tone: 'destructive' }),
} satisfies Record<string, Status | ((...args: never[]) => Status)>

// Status as text in its tone; live work gets a pulsing dot. wrap shows a failure reason in full.
export function StatusLabel({ status, wrap = false }: { status: Status; wrap?: boolean }) {
  const color = colors[toneColor[status.tone]]
  return (
    <View style={styles.status}>
      {status.live && <Pulse style={[styles.dot, { backgroundColor: color }]} />}
      <Text variant="label" numberOfLines={wrap ? undefined : 1} style={[styles.label, { color }]}>
        {status.label}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, minWidth: 0 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { flexShrink: 1, fontVariant: ['tabular-nums'] },
})
