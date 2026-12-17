import { useRouter, type Href } from 'expo-router'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'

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
import type { Transfer, TransferAction } from '@/features/downloads/transfers'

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

type Props = {
  transfer: Transfer
  onAction?: (transfer: Transfer, action: TransferAction) => void
  busyAction?: TransferAction | null
}

// Fixed lines per row: the bar stays while a transfer is in the queue and the figures are tabular, so ticks never move the layout.
export function TransferRow({ transfer, onAction, busyAction = null }: Props) {
  const router = useRouter()
  const { can } = useSession()
  const canWrite = can('downloads.write') && Boolean(onAction)
  const figures = liveFigures(transfer)
  const size = transfer.bytesTotal > 0 ? formatBytes(transfer.bytesTotal) : ''
  const rightMeta = figures || size
  const chooseHref = transfer.group === 'attention' && transfer.link && can('library.read') && can('library.write') ? jobReleasesHref(transfer.link) : null
  const quickToggle: 'pause' | 'resume' | null =
    canWrite && transfer.group === 'active'
      ? transfer.actions.includes('resume')
        ? 'resume'
        : transfer.actions.includes('pause')
          ? 'pause'
          : null
      : null
  const retryAction: 'reimport' | 'retry' | null =
    canWrite && transfer.group === 'attention'
      ? transfer.actions.includes('reimport')
        ? 'reimport'
        : transfer.actions.includes('retry')
          ? 'retry'
          : null
      : null

  return (
    <ListRow
      title={transfer.title}
      leading={<TransferArt transfer={transfer} width={38} />}
      trailing={
        quickToggle ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${quickToggle === 'resume' ? 'Resume' : 'Pause'} ${transfer.title}`}
            accessibilityState={{ busy: busyAction === quickToggle, disabled: busyAction !== null }}
            disabled={busyAction !== null}
            hitSlop={6}
            onPress={(event) => {
              event.stopPropagation()
              onAction?.(transfer, quickToggle)
            }}
            style={({ pressed }) => [styles.toggle, pressed && styles.togglePressed, busyAction !== null && styles.toggleDisabled]}>
            {busyAction === quickToggle ? (
              <ActivityIndicator size="small" color={colors.foreground} />
            ) : (
              <Icon
                ios={quickToggle === 'resume' ? 'play.fill' : 'pause.fill'}
                android={quickToggle === 'resume' ? 'play_arrow' : 'pause'}
                size={16}
                tone={quickToggle === 'resume' ? 'signal' : 'mutedForeground'}
              />
            )}
          </Pressable>
        ) : undefined
      }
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
          {(chooseHref || retryAction) && (
            <View style={styles.actions}>
              {chooseHref && (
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
              )}
              {retryAction && (
                <Button
                  label={retryAction === 'reimport' ? 'Retry import' : 'Retry'}
                  accessibilityLabel={`${retryAction === 'reimport' ? 'Retry import' : 'Retry'} ${transfer.title}`}
                  variant="outline"
                  size="sm"
                  busy={busyAction === retryAction}
                  disabled={busyAction !== null && busyAction !== retryAction}
                  icon={<Icon ios="arrow.clockwise" android="refresh" size={14} tone="foreground" />}
                  onPress={(event) => {
                    event.stopPropagation()
                    onAction?.(transfer, retryAction)
                  }}
                />
              )}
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
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm, rowGap: 2 },
  status: { flexShrink: 0, maxWidth: '100%' },
  figures: { flexShrink: 1, marginLeft: 'auto', fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingTop: space.xs },
  toggle: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  togglePressed: { opacity: 0.7, transform: [{ scale: 0.94 }] },
  toggleDisabled: { opacity: 0.45 },
})
