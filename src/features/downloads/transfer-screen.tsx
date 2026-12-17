import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import type { Job, TorrentJob, TorrentPeer } from '@/api/downloads'
import { useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { ErrorState } from '@/ui/query-view'
import { formatBytes, formatDuration, formatRelative, formatSpeed, unknown } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { ProgressBar } from '@/ui/progress'
import { jobReleasesHref } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonRows } from '@/ui/skeleton'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { useQueue, useTorrentDetail } from '@/features/downloads/queries'
import { TransferArt } from '@/features/downloads/transfer-row'
import { fromJob, fromTorrent, linkHref } from '@/features/downloads/transfers'

const shownPeers = 30

const ratio = (value: number) => (Number.isFinite(value) && value > 0 ? value.toFixed(2) : '0.00')

// "Seeds until ratio 2.00 or 3 days"; private torrents need both limits, public ones stop at the first.
export function seedRule(job: TorrentJob) {
  const days = job.seedTimeLimitMinutes / 1440
  const time = job.seedTimeLimitMinutes > 0 && (days >= 1 ? `${Math.round(days * 10) / 10} ${days === 1 ? 'day' : 'days'}` : formatDuration(job.seedTimeLimitMinutes * 60))
  const parts = [job.seedRatioLimit > 0 && `ratio ${ratio(job.seedRatioLimit)}`, time].filter(Boolean)
  return parts.length === 0 ? 'Stops when the download finishes' : `Until ${parts.join(job.seedRule === 'both' ? ' and ' : ' or ')}`
}

function Figure({ label, value }: { label: string; value: string }) {
  return <ListRow title={label} trailing={<Text tone="mutedForeground" style={styles.figure}>{value}</Text>} />
}

export function TransferScreen() {
  if (!useSession().can('downloads.read')) return <Screen><EmptyState title="You don’t have access to downloads" /></Screen>
  return <TransferDetails />
}

function TransferDetails() {
  const router = useRouter()
  const { can } = useSession()
  const params = useLocalSearchParams<{ protocol: string; id: string }>()
  const torrent = params.protocol === 'torrent'
  const { usenet, torrents, policy } = useQueue()
  const detail = useTorrentDetail(params.id, torrent)
  const paused = policy.data?.effective.paused ?? false
  const job = torrent ? undefined : usenet.data?.find((item) => item.id === params.id)
  // The list carries live figures. The detail adds individual peers and per-file progress.
  const torrentJob = torrent ? (torrents.data?.find((item) => item.id === params.id) ?? detail.data?.job) : undefined
  const transfer = job ? fromJob(job, paused) : torrentJob ? fromTorrent(torrentJob, paused) : undefined
  const list = torrent ? torrents : usenet
  const refresh = () => Promise.all([list.refetch(), policy.refetch(), torrent ? detail.refetch() : undefined])

  if (!transfer) {
    const failure = list.error ?? (torrent && !torrentJob ? detail.error : null)
    return (
      <Screen onRefresh={refresh}>
        <Stack.Screen options={{ title: '' }} />
        {list.isPending || (torrent && detail.isPending) ? (
          <SkeletonRows rows={3} />
        ) : failure ? (
          <ErrorState error={failure} onRetry={refresh} retrying={list.isFetching} />
        ) : (
          <EmptyState title="This transfer is no longer here" note="It may have been removed, or it is older than the recent history." />
        )}
      </Screen>
    )
  }

  return (
    <Screen onRefresh={refresh}>
      <Stack.Screen options={{ title: transfer.protocol === 'usenet' ? 'Usenet download' : 'Torrent', headerLargeTitle: false }} />
      <View style={styles.header}>
        <TransferArt transfer={transfer} width={64} />
        <View style={styles.heading}>
          <Text variant="heading">{transfer.title}</Text>
          <StatusLabel status={transfer.status} wrap />
        </View>
      </View>
      {transfer.percent !== null && <ProgressBar percent={transfer.percent} active={transfer.status.live ?? false} label={`${transfer.title} progress`} />}
      {transfer.error && (
        <Callout tone="danger" title="Why it failed">
          {transfer.error}
        </Callout>
      )}
      {transfer.group === 'attention' && transfer.link && can('library.read') && can('library.write') && (
        <Button
          label="Choose another release"
          icon={<Icon ios="magnifyingglass" android="search" size={15} tone="primaryForeground" />}
          onPress={() => router.push(jobReleasesHref(transfer.link!))}
        />
      )}
      {(list.isError || (torrent && detail.isError)) && <Callout tone="warning">Some transfer details could not be refreshed.</Callout>}
      {can('library.read') && transfer.link && (
        <List>
          <ListRow title={`Open ${transfer.link.title}`} subtitle={transfer.link.mediaType === 'music' ? 'Album' : transfer.link.mediaType === 'movie' ? 'Movie' : 'Series'} href={linkHref(transfer.link)} chevron />
        </List>
      )}
      <List>
        <Figure label="Size" value={formatBytes(transfer.bytesTotal > 0 ? transfer.bytesTotal : null)} />
        {transfer.group === 'active' && <Figure label="Downloaded" value={transfer.bytesTotal > 0 ? `${formatBytes(transfer.bytesDone)} · ${transfer.percent ?? 0}%` : unknown} />}
        {transfer.group === 'active' && <Figure label="Speed" value={transfer.bytesPerSecond > 0 ? formatSpeed(transfer.bytesPerSecond) : unknown} />}
        {transfer.group === 'active' && <Figure label="Time left" value={transfer.remainingSeconds !== null ? formatDuration(transfer.remainingSeconds) : unknown} />}
        {transfer.link && <Figure label="Library import" value={transfer.link.import === 'imported' ? 'Imported' : transfer.link.import === 'failed' ? 'Failed' : transfer.status.label === 'Importing' ? 'Importing' : 'Pending'} />}
        <Figure label="Added" value={formatRelative(transfer.addedAt)} />
        {transfer.group !== 'active' && <Figure label="Finished" value={formatRelative(transfer.finishedAt)} />}
        {job && job.segmentsTotal > 0 && <Figure label="Segments" value={`${job.segmentsDone.toLocaleString()} of ${job.segmentsTotal.toLocaleString()}`} />}
        {job && job.missingSegments > 0 && <Figure label="Missing segments" value={job.missingSegments.toLocaleString()} />}
      </List>
      {torrentJob && <Seeding job={torrentJob} />}
      {torrent && detail.data && <Text variant="label" tone="mutedForeground">Pull to refresh individual files and peers.</Text>}
      <Files job={job} torrent={detail.data?.job ?? torrentJob} />
      {torrent && detail.data && <Peers peers={detail.data.peers} />}
      <View style={styles.release}>
        <SectionHeader title="Release" />
        <Text variant="label" tone="mutedForeground" selectable>
          {transfer.release}
        </Text>
      </View>
    </Screen>
  )
}

function Seeding({ job }: { job: TorrentJob }) {
  return (
    <List>
      <Figure label="Peers" value={`${job.peers.toLocaleString()} · ${job.seeds.toLocaleString()} seeding`} />
      <Figure label="Uploaded" value={formatBytes(job.uploaded)} />
      <Figure label="Upload speed" value={job.uploadRate > 0 ? formatSpeed(job.uploadRate) : unknown} />
      <Figure label="Ratio" value={ratio(job.ratio)} />
      {job.status === 'seeding' && <Figure label="Seeding" value={`${formatDuration(job.seedingElapsedSeconds)} · ${seedRule(job)}`} />}
      {job.private && <Figure label="Tracker" value="Private" />}
    </List>
  )
}

function Files({ job, torrent }: { job?: Job; torrent?: TorrentJob }) {
  const files = job?.files.map((file) => ({ name: file.name, size: file.size, done: file.size })) ?? torrent?.files ?? []
  if (files.length === 0) return null
  return (
    <View style={styles.section}>
      <SectionHeader title={`Files · ${files.length.toLocaleString()}`} />
      <List>
        {files.map((file) => (
          <ListRow
            key={file.name}
            title={file.name}
            wrap
            subtitle={file.done < file.size ? `${formatBytes(file.done)} of ${formatBytes(file.size)}` : formatBytes(file.size)}
          />
        ))}
      </List>
    </View>
  )
}

function Peers({ peers }: { peers: TorrentPeer[] }) {
  if (peers.length === 0) return null
  return (
    <View style={styles.section}>
      <SectionHeader title={`Peers · ${peers.length.toLocaleString()}`} />
      <List>
        {peers.slice(0, shownPeers).map((peer) => (
          <ListRow
            key={peer.address}
            title={peer.client || peer.address}
            subtitle={peer.direction === 'incoming' ? 'Connected to us' : 'We connected'}
            trailing={<Text variant="label" tone="mutedForeground" style={styles.figure}>{`${Math.floor(peer.progress * 100)}%`}</Text>}
          />
        ))}
      </List>
      {peers.length > shownPeers && (
        <Text variant="label" tone="faintForeground">
          And {(peers.length - shownPeers).toLocaleString()} more.
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', gap: space.lg, alignItems: 'flex-start' },
  heading: { flex: 1, gap: space.xs },
  section: { gap: space.sm },
  release: { gap: space.xs },
  figure: { maxWidth: '70%', textAlign: 'right', fontVariant: ['tabular-nums'] },
})
