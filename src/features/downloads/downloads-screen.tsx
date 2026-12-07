import { useState } from 'react'
import { Alert, View } from 'react-native'

import type { DownloadStorage } from '@/api/downloads'
import { useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Callout } from '@/ui/callout'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { formatBytes, formatSpeed } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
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
              {can('downloads.write') && policy.data && <QueueSwitch paused={policy.data.config.paused} speed={queue.active.reduce((sum, transfer) => sum + transfer.bytesPerSecond, 0)} />}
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
                    <View style={{ gap: space.sm }}>
                      <SectionHeader title="Needs attention" />
                      <Rows transfers={queue.attention} />
                    </View>
                  )}
                  {queue.active.length > 0 ? (
                    <View style={{ gap: space.sm }}>
                      {queue.attention.length > 0 && <SectionHeader title="In progress" />}
                      <Rows transfers={queue.active} />
                    </View>
                  ) : (
                    <EmptyState title="Nothing downloading" note="Releases grabbed for a movie, series, or album appear here with live progress." />
                  )}
                </>
              ) : queue.finished.length > 0 ? (
                <View style={{ gap: space.sm }}>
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
              {storage.data && (
                <Text variant="label" tone="mutedForeground" style={{ fontVariant: ['tabular-nums'] }}>
                  Download storage · {storageLine(storage.data)}
                </Text>
              )}
            </>
          )}
        </QueryView>
      )}
    </Screen>
  )
}

// The queue-wide pause; it holds Usenet and torrents alike and the server keeps it until someone resumes.
function QueueSwitch({ paused, speed }: { paused: boolean; speed: number }) {
  const toggle = useQueuePause()
  const ask = queuePauseConfirmation(!paused)
  const press = () =>
    ask ? confirm({ ...ask, action: () => toggle.mutateAsync(false) }) : toggle.mutate(true, { onError: (error) => Alert.alert('Pause failed', describeError(error).note) })
  return (
    <List>
      <ListRow
        title={paused ? 'Resume all transfers' : 'Pause all transfers'}
        subtitle={paused ? 'Usenet and torrents wait until you resume' : speed > 0 ? `Downloading at ${formatSpeed(speed)}` : 'Nothing is moving right now'}
        leading={<Icon ios={paused ? 'play.fill' : 'pause.fill'} android={paused ? 'play_arrow' : 'pause'} tone={paused ? 'signal' : 'foreground'} />}
        onPress={press}
        disabled={toggle.isPending}
      />
    </List>
  )
}
