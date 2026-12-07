import type { Href } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { colors, radius, space } from '@/theme/tokens'
import { formatBytes, formatDuration, formatSpeed } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { ProgressBar } from '@/ui/progress'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import type { Transfer } from '@/features/downloads/transfers'

export const transferHref = ({ protocol, id }: Transfer): Href => ({ pathname: '/downloads/[protocol]/[id]', params: { protocol, id } })

// Speed and time left while bytes move; the stage word already carries the percent.
export function liveFigures(transfer: Transfer) {
  if (transfer.bytesPerSecond <= 0 || transfer.group !== 'active') return ''
  const left = transfer.remainingSeconds === null ? '' : ` · ${formatDuration(transfer.remainingSeconds)} left`
  return `${formatSpeed(transfer.bytesPerSecond)}${left}`
}

export function TransferArt({ transfer, width }: { transfer: Transfer; width: number }) {
  if (transfer.link) return <Poster src={transfer.link.poster} title={transfer.link.title} kind={transfer.link.mediaType} width={width} />
  return (
    <View style={[styles.art, { width, height: width }]}>
      <Icon ios="arrow.down.circle" android="download" size={width * 0.5} tone="faintForeground" />
    </View>
  )
}

// Fixed lines per row: the bar stays while a transfer is in the queue and the figures are tabular, so ticks never move the layout.
export function TransferRow({ transfer }: { transfer: Transfer }) {
  const figures = liveFigures(transfer)
  return (
    <ListRow
      title={transfer.title}
      leading={<TransferArt transfer={transfer} width={36} />}
      subtitle={
        <View style={styles.body}>
          {transfer.percent !== null && <ProgressBar percent={transfer.percent} active={transfer.status.live ?? false} label={`${transfer.title} progress`} />}
          <View style={styles.meta}>
            <View style={styles.status}>
              <StatusLabel status={transfer.status} wrap={transfer.group === 'attention'} />
            </View>
            {figures ? (
              <Text variant="label" tone="mutedForeground" numberOfLines={1} style={styles.figures}>
                {figures}
              </Text>
            ) : null}
          </View>
        </View>
      }
      trailing={
        transfer.bytesTotal > 0 ? (
          <Text variant="label" tone="mutedForeground" style={styles.size}>
            {formatBytes(transfer.bytesTotal)}
          </Text>
        ) : undefined
      }
      href={transferHref(transfer)}
      chevron
    />
  )
}

const styles = StyleSheet.create({
  art: { borderRadius: radius.md, backgroundColor: colors.raised, alignItems: 'center', justifyContent: 'center' },
  body: { gap: space.xs + 2, paddingTop: 2 },
  meta: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  status: { flexShrink: 1 },
  figures: { flexShrink: 0, marginLeft: 'auto', fontVariant: ['tabular-nums'] },
  size: { fontVariant: ['tabular-nums'] },
})
