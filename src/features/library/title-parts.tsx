import type { UseQueryResult } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import type { HistoryEntry, MediaFile, Title } from '@/api/movies'
import type { PlaybackTarget } from '@/api/playback'
import type { VideoKind } from '@/api/subtitles'
import { playerHref } from '@/player'
import { useSession } from '@/session/session'
import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { formatBytes, formatDate, formatRelative } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { playbackNote, usePlaybackSupported } from '@/ui/playback-support'
import { ProgressBar } from '@/ui/progress'
import { QueryView } from '@/ui/query-view'
import { routes, type ManageTarget } from '@/ui/routes'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'
import { failureText } from '@/ui/transfer-failure'
import { timeLeft, watchedPercent, type progressOf } from '@/ui/watching'

import { fileName, sentence, streamSummary } from './library-model'
import { useStreams, useSubtitles } from './queries'

const names = (list: string[] | null | undefined, limit: number) => (list ?? []).filter(Boolean).slice(0, limit).join(', ')

export function Credits({ directors, cast }: Pick<Title, 'directors' | 'cast'>) {
  const [by, starring] = [names(directors, 2), names(cast, 3)]
  if (!by && !starring) return null
  return (
    <Text tone="faintForeground" style={styles.credits}>
      {by ? 'Directed by ' : ''}
      {by ? <Text style={styles.credits}>{by}</Text> : null}
      {starring ? (by ? ', with ' : 'With ') : ''}
      {starring ? <Text style={styles.credits}>{starring}</Text> : null}
    </Text>
  )
}

// Everything about a title's files in one row; the sheet behind it holds the rest.
export function ManageRow({ target, title, note, write }: { target: ManageTarget; title: string; note: string; write: boolean }) {
  return (
    <List>
      <ListRow
        title={title}
        subtitle={note}
        leading={<Icon ios="internaldrive" android="hard_drive" size={19} tone="mutedForeground" />}
        trailing={
          <Text variant="label" tone="mutedForeground" style={styles.manage}>
            {write ? 'Manage' : 'Details'}
          </Text>
        }
        href={routes.manage(target)}
        chevron
      />
    </List>
  )
}

// The same sheet from the top of the page.
export function ManageAction({ target, title }: { target: ManageTarget; title: string }) {
  const router = useRouter()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Manage ${title}`} hitSlop={8} onPress={() => router.push(routes.manage(target))} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <Icon ios="ellipsis" android="more_horiz" size={20} />
    </Pressable>
  )
}

// A download that failed, why, and the way to another release for whoever may choose one.
export function FailedDownload({ reason, target, write }: { reason: string; target: ManageTarget; write: boolean }) {
  const router = useRouter()
  return (
    <View style={styles.failed}>
      <Callout tone="danger" title="Download failed">
        {reason || 'The download could not complete.'}
      </Callout>
      {write && <Button label="Choose another release" variant="outline" onPress={() => router.push(routes.manage(target, { releases: true }))} />}
    </View>
  )
}

type Watched = ReturnType<typeof progressOf>

// Play, or Resume with how far the person got. label names the episode a series goes on with.
export function PlayButton({ target, title, label = '', watched }: { target: PlaybackTarget; title: string; label?: string; watched?: Watched }) {
  const router = useRouter()
  const supported = usePlaybackSupported()
  const left = watched?.paused && watched.item ? timeLeft(watched.item) : ''
  const verb = watched?.paused ? 'Resume' : 'Play'
  const percent = watched?.paused && watched.item ? watchedPercent(watched.item) : 0
  return (
    <View style={styles.play}>
      <Button
        label={`${[verb, label].filter(Boolean).join(' ')}${left ? `, ${left}` : ''}`}
        accessibilityLabel={`${verb} ${title}`}
        icon={<Icon ios="play.fill" android="play_arrow" size={15} tone="primaryForeground" />}
        busy={supported === undefined}
        disabled={supported !== 'supported'}
        onPress={() => router.push(playerHref(target))}
      />
      {percent > 0 && <ProgressBar percent={percent} active={false} label={`${title} watched`} />}
      {supported && supported !== 'supported' && (
        <Text variant="label" tone="mutedForeground">
          {playbackNote(supported)}
        </Text>
      )}
    </View>
  )
}

// A small play control for a row, beside its own link; left out where the server cannot stream.
export function PlayIcon({ target, title }: { target: Parameters<typeof playerHref>[0]; title: string }) {
  const router = useRouter()
  if (usePlaybackSupported() !== 'supported') return null
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Play ${title}`} hitSlop={10} onPress={() => router.push(playerHref(target))} style={({ pressed }) => [styles.playIcon, pressed && styles.pressed]}>
      <Icon ios="play.fill" android="play_arrow" size={13} tone="primaryForeground" />
    </Pressable>
  )
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <SectionHeader title={title} />
      {children}
    </View>
  )
}

// Each copy on disk, with the audio and subtitle streams of the copy the server probes when the account can read them.
// action is a control beside each copy, such as deleting it.
export function FileList({ kind, id, files, action }: { kind: VideoKind; id: string; files: MediaFile[]; action?: (file: MediaFile) => ReactNode }) {
  const video = useSubtitles(kind, id).data?.video
  const probe = useStreams(kind, id, video && `${video.rootId}:${video.path}`)
  const streams = useSession().can('subtitles.read') ? (probe.data ?? []) : []
  const audio = streamSummary(streams, 'audio')
  const embedded = streamSummary(streams, 'subtitle')
  // With several copies, say which one the streams belong to.
  const of = files.length > 1 && video ? ` in ${fileName(video.path)}` : ''
  return (
    <List>
      {files.map((file) => (
        <ListRow
          key={`${file.rootId}:${file.path}`}
          wrap
          title={fileName(file.path)}
          subtitle={[file.quality || 'Unknown quality', formatBytes(file.size), `added ${formatDate(file.importedAt)}`, file.missing && 'not found on disk'].filter(Boolean).join(' · ')}
          menu={action?.(file)}
        />
      ))}
      {audio ? <ListRow wrap title={`Audio${of}`} subtitle={audio} /> : null}
      {embedded ? <ListRow wrap title={`Subtitles${of || ' in the file'}`} subtitle={embedded} /> : null}
    </List>
  )
}

export function HistoryList({ query, only }: { query: UseQueryResult<HistoryEntry[]>; only?: (entry: HistoryEntry) => boolean }) {
  return (
    <QueryView query={query} loading={<SkeletonRows rows={2} label="Loading history" />} empty={{ when: (entries) => !entries.some(only ?? (() => true)), title: 'Nothing has happened yet' }}>
      {(entries) => (
        <List>
          {entries
            .filter(only ?? (() => true))
            .slice(0, 10)
            .map((entry) => (
              <ListRow
                key={entry.id}
                wrap
                title={sentence((entry.type || 'event').replace(/[-_]/g, ' '))}
                subtitle={entry.message ? (entry.type === 'download-failed' ? failureText(entry.message.replace(/^download failed:\s*/i, '')) : sentence(entry.message)) : undefined}
                trailing={
                  <Text variant="label" tone="mutedForeground">
                    {formatRelative(entry.createdAt)}
                  </Text>
                }
              />
            ))}
        </List>
      )}
    </QueryView>
  )
}

const styles = StyleSheet.create({
  credits: { fontSize: 14, lineHeight: 20 },
  manage: { fontSize: 14, lineHeight: 19 },
  action: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  failed: { gap: space.md },
  section: { gap: space.md },
  play: { gap: space.md },
  playIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7, transform: [{ scale: 0.94 }] },
})
