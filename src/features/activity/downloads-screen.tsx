import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import type { DownloadStorage, TransferPolicy } from '@/api/downloads'
import { useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { formatBytes, formatSpeed } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List } from '@/ui/list'
import { ProgressBar } from '@/ui/progress'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { Segmented } from '@/ui/segmented'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'
import { queuePauseLabel, useClearFinishedTorrents, useQueuePause, useTransferAction } from '@/features/activity/actions'
import { describePolicy } from '@/features/activity/policy'
import { refetchEnabled, useQueue, useStorage } from '@/features/activity/queries'
import { TransferRow } from '@/features/activity/transfer-row'
import { buildQueue, shownHistory, type Transfer, type TransferAction } from '@/features/activity/transfers'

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

export function Rows({
  transfers,
  onAction,
  pending,
}: {
  transfers: Transfer[]
  onAction?: (transfer: Transfer, action: TransferAction) => void
  pending?: { key: string; action: TransferAction } | null
}) {
  return (
    <List>
      {transfers.map((transfer) => {
        const key = `${transfer.protocol}:${transfer.id}`
        return <TransferRow key={key} transfer={transfer} onAction={onAction} busyAction={pending?.key === key ? pending.action : null} />
      })}
    </List>
  )
}

function Queue() {
  const router = useRouter()
  const { can } = useSession()
  const { usenet, torrents, policy } = useQueue()
  const storage = useStorage()
  const queuePause = useQueuePause()
  const transferAction = useTransferAction()
  const clearFinished = useClearFinishedTorrents()
  const [view, setView] = useState<'queue' | 'finished'>('queue')
  const effective = policy.data?.effective
  const notice = policy.data ? describePolicy(policy.data) : null
  const queue = buildQueue(usenet.data, torrents.data, effective?.paused)
  const clearableTorrents = (torrents.data ?? []).filter((job) => job.status === 'completed' && job.processing?.state !== 'pending' && job.processing?.state !== 'running')
  const refresh = () => refetchEnabled(usenet, torrents, policy, storage)
  const upload = queue.active.reduce((sum, transfer) => sum + (transfer.uploadRate ?? 0), 0)
  const speed = queue.active.reduce((sum, transfer) => sum + transfer.bytesPerSecond, 0)
  const canControl = can('downloads.write')
  const canViewPolicy = can('settings.read') || can('settings.write')
  const runRowAction = (transfer: Transfer, action: TransferAction) => {
    void transferAction.run(transfer, action)
  }

  return (
    <Screen onRefresh={refresh}>
      {torrents.isPending ? (
        <SkeletonRows />
      ) : (
        <QueryView query={usenet}>
          {() => (
            <>
              {torrents.isError && <Callout tone="warning" title="Torrents could not be loaded">{describeError(torrents.error).note}</Callout>}
              {policy.isError && <Callout tone="warning" title="Download controls could not be loaded">{describeError(policy.error).note}</Callout>}
              {notice && (
                <Callout tone={notice.tone} title={notice.title}>
                  {notice.detail || undefined}
                </Callout>
              )}
              {queue.active.length > 0 && <QueueBanner speed={speed} upload={upload} />}
              {policy.data && (canControl || canViewPolicy) && (
                <ControlsBar
                  policy={policy.data}
                  canControl={canControl}
                  canViewPolicy={canViewPolicy}
                  pausing={queuePause.busy}
                  onTogglePause={() => void queuePause.toggle(policy.data!)}
                  onOpenPolicy={() => router.push(routes.downloadsPolicy)}
                />
              )}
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
                      <Rows transfers={queue.attention} onAction={runRowAction} pending={transferAction.pending} />
                    </View>
                  )}
                  {queue.active.length > 0 ? (
                    <View style={styles.section}>
                      {queue.attention.length > 0 && <SectionHeader title="In progress" />}
                      <Rows transfers={queue.active} onAction={runRowAction} pending={transferAction.pending} />
                    </View>
                  ) : queue.attention.length === 0 && (
                    <EmptyState title="Nothing downloading" note="Releases grabbed for a movie, series, or album appear here with live progress." />
                  )}
                </>
              ) : queue.finished.length > 0 ? (
                <View style={styles.section}>
                  {canControl && clearableTorrents.length > 0 && (
                    <View style={styles.clearRow}>
                      <Button
                        label="Clear finished torrents"
                        variant="outline"
                        size="sm"
                        busy={clearFinished.busy}
                        onPress={() => void clearFinished.clear(clearableTorrents.map((job) => job.id))}
                      />
                    </View>
                  )}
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
              {can('settings.read') && storage.data && <StorageCard storage={storage.data} />}
            </>
          )}
        </QueryView>
      )}
    </Screen>
  )
}

function ControlsBar({
  policy,
  canControl,
  canViewPolicy,
  pausing,
  onTogglePause,
  onOpenPolicy,
}: {
  policy: TransferPolicy
  canControl: boolean
  canViewPolicy: boolean
  pausing: boolean
  onTogglePause: () => void
  onOpenPolicy: () => void
}) {
  const manual = policy.config.paused
  return (
    <View style={styles.controls}>
      {canControl && (
        <View style={styles.controlSlot}>
          <Button
            label={queuePauseLabel(policy)}
            variant={manual ? 'primary' : 'outline'}
            size="sm"
            busy={pausing}
            icon={
              <Icon
                ios={manual ? 'play.fill' : 'pause.fill'}
                android={manual ? 'play_arrow' : 'pause'}
                size={14}
                tone={manual ? 'primaryForeground' : 'foreground'}
              />
            }
            onPress={onTogglePause}
          />
        </View>
      )}
      {canViewPolicy && (
        <View style={styles.controlSlot}>
          <Button
            label="Speed & schedule"
            variant="outline"
            size="sm"
            icon={<Icon ios="gauge.with.needle" android="speed" size={15} tone="foreground" />}
            onPress={onOpenPolicy}
          />
        </View>
      )}
    </View>
  )
}

function QueueBanner({ speed, upload }: { speed: number; upload: number }) {
  return (
    <View style={styles.banner}>
      {([['Downloading', speed], ['Uploading', upload]] as const).map(([label, rate]) => (
        <View key={label} style={styles.bannerInfo}>
          <Text variant="label" tone="mutedForeground">{label}</Text>
          <Text variant="heading" style={styles.figures}>{formatSpeed(rate)}</Text>
        </View>
      ))}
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
  controls: { flexDirection: 'row', gap: space.sm },
  controlSlot: { flex: 1 },
  clearRow: { alignItems: 'flex-start' },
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
