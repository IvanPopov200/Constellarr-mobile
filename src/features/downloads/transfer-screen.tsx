import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import type { Job, SeedLimitOrigin, TorrentJob, TorrentLimits, TorrentPeer } from '@/api/downloads'
import { useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { ErrorState } from '@/ui/query-view'
import { formatBytes, formatDuration, formatRelative, formatSpeed, unknown } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { ProgressBar } from '@/ui/progress'
import { jobReleasesHref } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { Segmented } from '@/ui/segmented'
import { SkeletonRows } from '@/ui/skeleton'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { TextField } from '@/ui/text-field'
import { actionLabels, useTorrentSeedLimits, useTransferAction } from '@/features/downloads/actions'
import { parseDecimal } from '@/features/downloads/policy'
import { useQueue, useTorrentDetail } from '@/features/downloads/queries'
import { TransferArt } from '@/features/downloads/transfer-row'
import { fromJob, fromTorrent, linkHref, type Transfer, type TransferAction } from '@/features/downloads/transfers'

const shownPeers = 30
const maxSeedMinutes = 525_600

const ratio = (value: number) => (Number.isFinite(value) && value > 0 ? value.toFixed(2) : '0.00')

// "Seeds until ratio 2.00 or 3 days"; private torrents need both limits, public ones stop at the first.
export function seedRule(job: TorrentJob) {
  const days = job.seedTimeLimitMinutes / 1440
  const time = job.seedTimeLimitMinutes > 0 && (days >= 1 ? `${Math.round(days * 10) / 10} ${days === 1 ? 'day' : 'days'}` : formatDuration(job.seedTimeLimitMinutes * 60))
  const parts = [job.seedRatioLimit > 0 && `ratio ${ratio(job.seedRatioLimit)}`, time].filter(Boolean)
  return parts.length === 0 ? 'Stops when the download finishes' : `Until ${parts.join(job.seedRule === 'both' ? ' and ' : ' or ')}`
}

const originLabels: Record<SeedLimitOrigin, string> = {
  default: 'from the defaults',
  source: 'from its Torznab source',
  torrent: 'set for this torrent',
}

export function seedOriginText(job: Pick<TorrentJob, 'seedRatioFrom' | 'seedTimeFrom'>) {
  if (!job.seedRatioFrom || !job.seedTimeFrom) return ''
  if (job.seedRatioFrom === job.seedTimeFrom) {
    const label = originLabels[job.seedRatioFrom]
    return `${label.charAt(0).toUpperCase()}${label.slice(1)}.`
  }
  return `Ratio ${originLabels[job.seedRatioFrom]}, time ${originLabels[job.seedTimeFrom]}.`
}

type TimeUnit = 'days' | 'h' | 'min'
const timeUnitScale: Record<TimeUnit, number> = { days: 1440, h: 60, min: 1 }
const timeUnits: { value: TimeUnit; label: string }[] = [
  { value: 'days', label: 'Days' },
  { value: 'h', label: 'Hours' },
  { value: 'min', label: 'Minutes' },
]

// Picks the largest unit that divides minutes cleanly so opening and saving never rounds a stored value.
export function pickSeedTimeUnit(minutes: number, preferDays: boolean): TimeUnit {
  if (!minutes) return preferDays ? 'days' : 'min'
  if (minutes % 1440 === 0) return 'days'
  if (minutes % 60 === 0) return 'h'
  return 'min'
}

export function seedLimitChanges(job: Pick<TorrentJob, 'seedRatioLimit' | 'seedTimeLimitMinutes'>, nextRatio: number, nextMinutes: number): TorrentLimits {
  return {
    ...(nextRatio !== job.seedRatioLimit && { seedRatioLimit: nextRatio }),
    ...(nextMinutes !== job.seedTimeLimitMinutes && { seedTimeLimitMinutes: nextMinutes }),
  }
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
  const transferAction = useTransferAction()
  const paused = policy.data?.effective.paused ?? false
  const job = torrent ? undefined : usenet.data?.find((item) => item.id === params.id)
  // The list carries live figures. The detail adds individual peers, seed origins, and per-file progress.
  const listTorrent = torrent ? torrents.data?.find((item) => item.id === params.id) : undefined
  const detailTorrent = detail.data?.job
  const torrentJob = torrent ? (listTorrent && detailTorrent ? { ...detailTorrent, ...listTorrent, seedRatioFrom: detailTorrent.seedRatioFrom, seedTimeFrom: detailTorrent.seedTimeFrom } : listTorrent ?? detailTorrent) : undefined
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

  const runAction = async (action: TransferAction) => {
    const done = await transferAction.run(transfer, action)
    if (done && (action === 'remove' || action === 'delete')) router.back()
  }

  const canWrite = can('downloads.write')
  const showChoose = transfer.group === 'attention' && transfer.link && can('library.read') && can('library.write')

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
      {(showChoose || (canWrite && transfer.actions.length > 0)) && (
        <TransferActions
          transfer={transfer}
          canWrite={canWrite}
          showChoose={Boolean(showChoose)}
          onChoose={() => router.push(jobReleasesHref(transfer.link!))}
          onAction={(action) => void runAction(action)}
          isBusy={(action) => transferAction.isBusy(transfer, action)}
          anyBusy={transferAction.isBusy(transfer)}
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
      {torrentJob && <SeedLimitsSection key={`${torrentJob.id}-${torrentJob.seedRule}-${torrentJob.seedRatioLimit}-${torrentJob.seedTimeLimitMinutes}`} job={torrentJob} canWrite={canWrite} />}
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

function actionIcon(action: TransferAction, primary: boolean) {
  const tone = primary ? 'primaryForeground' : 'foreground'
  switch (action) {
    case 'pause':
      return <Icon ios="pause.fill" android="pause" size={14} tone={tone} />
    case 'resume':
      return <Icon ios="play.fill" android="play_arrow" size={14} tone={tone} />
    case 'retry':
    case 'reimport':
      return <Icon ios="arrow.clockwise" android="refresh" size={14} tone={tone} />
    case 'stopSeeding':
      return <Icon ios="stop.fill" android="stop" size={14} tone={tone} />
    case 'recheck':
      return <Icon ios="checkmark.shield" android="verified" size={14} tone={tone} />
    case 'cancel':
    case 'reject':
    case 'dismiss':
      return <Icon ios="xmark" android="close" size={14} tone={action === 'dismiss' ? tone : 'destructive'} />
    case 'remove':
    case 'delete':
      return <Icon ios="trash" android="delete" size={14} tone="destructive" />
  }
}

function TransferActions({
  transfer,
  canWrite,
  showChoose,
  onChoose,
  onAction,
  isBusy,
  anyBusy,
}: {
  transfer: Transfer
  canWrite: boolean
  showChoose: boolean
  onChoose: () => void
  onAction: (action: TransferAction) => void
  isBusy: (action: TransferAction) => boolean
  anyBusy: boolean
}) {
  const actions = canWrite ? transfer.actions : []
  const primaryAction: TransferAction | null = !showChoose ? (actions.includes('resume') ? 'resume' : actions.includes('reimport') ? 'reimport' : actions.includes('retry') ? 'retry' : null) : null
  const secondary = actions.filter((action) => action !== primaryAction)
  return (
    <View style={styles.actionsBlock}>
      {showChoose && (
        <Button
          label="Choose another release"
          icon={<Icon ios="magnifyingglass" android="search" size={15} tone="primaryForeground" />}
          onPress={onChoose}
        />
      )}
      {primaryAction && (
        <Button
          label={actionLabels[primaryAction]}
          variant="primary"
          busy={isBusy(primaryAction)}
          disabled={anyBusy && !isBusy(primaryAction)}
          icon={actionIcon(primaryAction, true)}
          onPress={() => onAction(primaryAction)}
        />
      )}
      {secondary.length > 0 && (
        <View style={styles.actionRow}>
          {secondary.map((action) => (
            <Button
              key={action}
              label={actionLabels[action]}
              variant="outline"
              size="sm"
              busy={isBusy(action)}
              disabled={anyBusy && !isBusy(action)}
              icon={actionIcon(action, false)}
              onPress={() => onAction(action)}
            />
          ))}
        </View>
      )}
    </View>
  )
}

function SeedLimitsSection({ job, canWrite }: { job: TorrentJob; canWrite: boolean }) {
  const both = job.seedRule === 'both'
  const zeroHint = both ? '0 counts as already met.' : '0 turns this limit off.'
  const initialUnit = pickSeedTimeUnit(job.seedTimeLimitMinutes, both)
  const [ratioText, setRatioText] = useState(String(job.seedRatioLimit))
  const [unit, setUnit] = useState<TimeUnit>(initialUnit)
  const [timeText, setTimeText] = useState(String(job.seedTimeLimitMinutes / timeUnitScale[initialUnit]))
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<'save' | 'reset' | null>(null)
  const save = useTorrentSeedLimits(job.id)

  const parsedRatio = parseDecimal(ratioText)
  const parsedTime = parseDecimal(timeText)
  const minutes = parsedTime === null ? null : Math.round(parsedTime * timeUnitScale[unit])
  const changes = parsedRatio !== null && minutes !== null ? seedLimitChanges(job, parsedRatio, minutes) : {}
  const dirty = Object.keys(changes).length > 0
  const origin = seedOriginText(job)
  const seeded = job.seedingElapsedSeconds >= 60 ? `Seeded ${formatDuration(job.seedingElapsedSeconds)} so far.` : ''

  const changeUnit = (nextUnit: TimeUnit) => {
    const currentMinutes = parsedTime === null ? job.seedTimeLimitMinutes : Math.round(parsedTime * timeUnitScale[unit])
    setUnit(nextUnit)
    setTimeText(String(Number((currentMinutes / timeUnitScale[nextUnit]).toFixed(2))))
  }

  const runSave = async (limits: TorrentLimits, nextMode: 'save' | 'reset') => {
    setMode(nextMode)
    setError(null)
    try {
      await save.mutateAsync(limits)
    } catch (cause) {
      setError(describeError(cause).note)
    } finally {
      setMode(null)
    }
  }

  const submit = () => {
    if (parsedRatio === null || minutes === null || minutes > maxSeedMinutes) {
      setError(`Enter a ratio and a time between 0 and ${Math.floor(maxSeedMinutes / timeUnitScale[unit])} ${unit}.`)
      return
    }
    void runSave(changes, 'save')
  }

  return (
    <View style={styles.section}>
      <SectionHeader title="Seeding limits" />
      <View style={styles.seedCard}>
        <Text variant="label" tone="mutedForeground">
          {[seedRule(job), both && 'private torrents need both', origin, seeded].filter(Boolean).join(' · ')}
        </Text>
        {canWrite && (
          <>
            <View style={styles.seedField}>
              <TextField
                label={both ? 'Seed until ratio' : 'Stop at ratio'}
                value={ratioText}
                onChangeText={(value) => {
                  setRatioText(value)
                  setError(null)
                }}
                keyboardType="decimal-pad"
                placeholder="0"
              />
              <Text variant="caption" tone="faintForeground">
                {zeroHint}
              </Text>
            </View>
            <View style={styles.seedField}>
              <TextField
                label={both ? `And at least (${unit})` : `Or after (${unit})`}
                value={timeText}
                onChangeText={(value) => {
                  setTimeText(value)
                  setError(null)
                }}
                keyboardType="decimal-pad"
                placeholder="0"
              />
              <Segmented options={timeUnits} value={unit} onChange={changeUnit} />
              <Text variant="caption" tone="faintForeground">
                {zeroHint}
              </Text>
            </View>
            {error ? <Callout tone="danger">{error}</Callout> : null}
            <View style={styles.actionRow}>
              <Button label="Save limits" variant="outline" size="sm" busy={mode === 'save'} disabled={mode !== null || !dirty} onPress={submit} />
              {(job.seedRatioFrom === 'torrent' || job.seedTimeFrom === 'torrent') && (
                <Button
                  label="Use defaults"
                  variant="outline"
                  size="sm"
                  busy={mode === 'reset'}
                  disabled={mode !== null}
                  onPress={() => void runSave({ seedRatioLimit: null, seedTimeLimitMinutes: null }, 'reset')}
                />
              )}
            </View>
          </>
        )}
      </View>
    </View>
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
  actionsBlock: { gap: space.sm },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  section: { gap: space.sm },
  seedCard: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  seedField: { gap: space.xs },
  release: { gap: space.xs },
  figure: { maxWidth: '70%', textAlign: 'right', fontVariant: ['tabular-nums'] },
})
