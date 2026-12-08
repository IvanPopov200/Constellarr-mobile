import { useState } from 'react'
import { Alert, StyleSheet, View } from 'react-native'

import type { DownloadStorage } from '@/api/downloads'
import { useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { formatBytes, formatSpeed } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List } from '@/ui/list'
import { ProgressBar } from '@/ui/progress'
import { QueryView } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { Segmented } from '@/ui/segmented'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'
import { queuePauseConfirmation } from '@/features/downloads/actions'
import { refetchEnabled, useQueue, useQueuePause, useStorage } from '@/features/downloads/queries'
import { TransferRow } from '@/features/downloads/transfer-row'
import { buildQueue, shownHistory, type Transfer } from '@/features/downloads/transfers'

export function storageLine(storage: DownloadStorage) {
  const reserve = storage.reserveBytes > 0 ? ` · keeps ${formatBytes(storage.reserveBytes)} clear` : ''
  return `${formatBytes(storage.freeBytes)} free of ${formatBytes(storage.totalBytes)}${reserve}`
}

// While the account is still loading the queue renders, and the server answers 403 if it must.
export function DownloadsScreen() {
  const { user, can } = useSession()
  if (user && !can('downloads.read')) {
    return (
      <Screen>
        <EmptyState title="You don’t have access to downloads" note="Ask an administrator to add downloads to your role." />
      </Screen>
    )
  }
  return <Queue />
}

function Rows({ transfers }: { transfers: Transfer[] }) {
  return (
    <List>
      {transfers.map((transfer) => (
        <TransferRow key={`${transfer.protocol}:${transfer.id}`} transfer={transfer} />
      ))}
    </List>
  )
}

function Queue() {
  const { can } = useSession()
  const { usenet, torrents, policy } = useQueue()
  const storage = useStorage()
  const [view, setView] = useState<'queue' | 'finished'>('queue')
  const effective = policy.data?.effective
  const queue = buildQueue(usenet.data, torrents.data, effective?.paused)
  const refresh = () => refetchEnabled(usenet, torrents, policy, storage)
  const speed = queue.active.reduce((sum, transfer) => sum + transfer.bytesPerSecond, 0)

  return (
    <Screen onRefresh={refresh}>
      {torrents.isPending ? (
        <SkeletonRows />
      ) : (
        <QueryView query={usenet}>
          {() => (
            <>
              {torrents.isError && <Callout tone="warning" title="Torrents could not be loaded">{describeError(torrents.error).note}</Callout>}
              {effective?.paused && (
                <Callout tone="warning" title={effective.held ? 'Waiting for disk space' : 'Transfers are paused'}>
                  {effective.reason}
                </Callout>
              )}
              {can('downloads.write') && policy.data && <QueueBanner paused={policy.data.config.paused} speed={speed} activeCount={queue.active.length} />}
              <Segmented
                options={[
                  { value: 'queue', label: 'Queue', count: queue.active.length + queue.attention.length },
                  { value: 'finished', label: 'Finished', count: queue.finished.length },
                ]}
                value={view}
                onChange={setView}
              />
              {view === 'queue' ? (
                <>
                  {queue.attention.length > 0 && (
                    <View style={styles.section}>
                      <SectionHeader title="Needs attention" />
                      <Rows transfers={queue.attention} />
                    </View>
                  )}
                  {queue.active.length > 0 ? (
                    <View style={styles.section}>
                      {queue.attention.length > 0 && <SectionHeader title="In progress" />}
                      <Rows transfers={queue.active} />
                    </View>
                  ) : (
                    <EmptyState title="Nothing downloading" note="Releases grabbed for a movie, series, or album appear here with live progress." />
                  )}
                </>
              ) : queue.finished.length > 0 ? (
                <View style={styles.section}>
                  <Rows transfers={queue.finished} />
                  {queue.finished.length >= shownHistory && (
                    <Text variant="label" tone="faintForeground">
                      The latest {shownHistory} finished transfers. The web app keeps the full history.
                    </Text>
                  )}
                </View>
              ) : (
                <EmptyState title="Nothing finished yet" note="Completed and cancelled transfers appear here." />
              )}
              {storage.data && <StorageCard storage={storage.data} />}
            </>
          )}
        </QueryView>
      )}
    </Screen>
  )
}

// Live throughput summary + queue-wide pause/resume control.
function QueueBanner({ paused, speed, activeCount }: { paused: boolean; speed: number; activeCount: number }) {
  const toggle = useQueuePause()
  const ask = queuePauseConfirmation(!paused)
  const press = () =>
    ask ? confirm({ ...ask, action: () => toggle.mutateAsync(false) }) : toggle.mutate(true, { onError: (error) => Alert.alert('Pause failed', describeError(error).note) })
  const headline = paused ? 'Paused' : speed > 0 ? formatSpeed(speed) : 'Idle'
  const detail = paused
    ? 'Usenet and torrents wait until you resume'
    : activeCount > 0
      ? `${activeCount} active ${activeCount === 1 ? 'transfer' : 'transfers'}`
      : 'Nothing is moving right now'
  return (
    <View style={styles.banner}>
      <View style={styles.bannerInfo}>
        <Text variant="mediaTitle" tone={paused ? 'signal' : 'foreground'} style={styles.figures}>
          {headline}
        </Text>
        <Text variant="label" tone="mutedForeground" numberOfLines={1}>
          {detail}
        </Text>
      </View>
      <Button
        label={paused ? 'Resume' : 'Pause'}
        variant={paused ? 'primary' : 'outline'}
        size="sm"
        pill
        busy={toggle.isPending}
        icon={<Icon ios={paused ? 'play.fill' : 'pause.fill'} android={paused ? 'play_arrow' : 'pause'} size={13} tone={paused ? 'primaryForeground' : 'foreground'} />}
        onPress={press}
      />
    </View>
  )
}

function StorageCard({ storage }: { storage: DownloadStorage }) {
  const used = storage.totalBytes > 0 ? Math.max(0, Math.min(100, ((storage.totalBytes - storage.freeBytes) / storage.totalBytes) * 100)) : 0
  const tight = storage.reserveBytes > 0 ? storage.freeBytes <= storage.reserveBytes * 1.5 : used > 90
  return (
    <View style={styles.storage}>
      <View style={styles.storageTop}>
        <Text variant="label" style={styles.storageTitle}>
          Download storage
        </Text>
        <Text variant="caption" tone={tight ? 'signal' : 'faintForeground'} style={styles.figures}>
          {Math.round(used)}% used
        </Text>
      </View>
      <ProgressBar percent={used} active={tight} label="Download storage used" />
      <Text variant="label" tone="mutedForeground" style={styles.figures}>
        {storageLine(storage)}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  bannerInfo: { flex: 1, minWidth: 0, gap: 2 },
  figures: { fontVariant: ['tabular-nums'] },
  storage: {
    gap: space.sm,
    padding: space.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  storageTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  storageTitle: { fontWeight: '600' },
})
