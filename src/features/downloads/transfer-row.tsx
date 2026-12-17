import { useRouter, type Href } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { formatBytes, formatDuration, formatSpeed } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { ProgressBar } from '@/ui/progress'
import { jobReleasesHref } from '@/ui/routes'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import type { Transfer } from '@/features/downloads/transfers'

export const transferHref = ({ protocol, id }: Transfer): Href => ({ pathname: '/downloads/[protocol]/[id]', params: { protocol, id } })

// Speed and time left while bytes move; the stage word already carries the percent.
export function liveFigures(transfer: Transfer) {
  if (transfer.group !== 'active') return ''
  if (transfer.bytesPerSecond <= 0) return transfer.uploadRate ? `↑ ${formatSpeed(transfer.uploadRate)}` : ''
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
  const router = useRouter()
  const { can } = useSession()
  const figures = liveFigures(transfer)
  const size = transfer.bytesTotal > 0 ? formatBytes(transfer.bytesTotal) : ''
  const rightMeta = figures || size
  const chooseHref = transfer.group === 'attention' && transfer.link && can('library.read') && can('library.write') ? jobReleasesHref(transfer.link) : null
  return (
    <ListRow
      title={transfer.title}
      leading={<TransferArt transfer={transfer} width={38} />}
      subtitle={
        <View style={styles.body}>
          {transfer.percent !== null && <ProgressBar percent={transfer.percent} active={transfer.status.live ?? false} label={`${transfer.title} progress`} />}
          <View style={styles.meta}>
            <View style={styles.status}>
              <StatusLabel status={transfer.status} wrap={transfer.group === 'attention'} />
            </View>
            {rightMeta ? (
              <Text variant="label" tone="mutedForeground" numberOfLines={1} style={styles.figures}>
                {rightMeta}
              </Text>
            ) : null}
          </View>
          {chooseHref && (
            <View style={styles.action}>
              <Button
                label="Choose another release"
                accessibilityLabel={`Choose another release for ${transfer.title}`}
                variant="outline"
                size="sm"
                icon={<Icon ios="magnifyingglass" android="search" size={14} tone="foreground" />}
                onPress={(event) => {
                  event.stopPropagation()
                  router.push(chooseHref)
                }}
              />
            </View>
          )}
        </View>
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
  action: { alignSelf: 'flex-start', paddingTop: space.xs },
})
