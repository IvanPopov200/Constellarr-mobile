import type { UseQueryResult } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Switch, View, useWindowDimensions } from 'react-native'

import type { HistoryEntry, MediaFile, Title } from '@/api/movies'
import type { VideoKind } from '@/api/subtitles'
import { playerHref } from '@/player'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { BackdropArtwork, RatingBadge, TagPill } from '@/ui/cinematic'
import { describeError } from '@/ui/errors'
import { formatBytes, formatDate, formatRelative } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { ProgressBar } from '@/ui/progress'
import { QueryView } from '@/ui/query-view'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonRows } from '@/ui/skeleton'
import { StatusLabel, type Status } from '@/ui/status'
import { Text } from '@/ui/text'

import { fileName, sentence, streamSummary } from './library-model'
import { usePlaybackSupported, useStreams, useSubtitles } from './queries'

// Full-bleed atmospheric hero with blurred artwork fading into the dark canvas, elevated poster, facts, rating, and status.
export function TitleHero({
  poster,
  kind,
  title,
  facts,
  certification,
  rating,
  status,
  progress,
}: {
  poster: string
  kind: 'movie' | 'tv'
  title: string
  facts: (string | false | null | undefined)[]
  certification?: string | null
  rating?: number | null
  status: Status
  progress?: number
}) {
  const { width } = useWindowDimensions()
  const cleanCert = certification && certification !== 'N/A' ? certification : ''
  return (
    <View style={styles.hero}>
      <BackdropArtwork poster={poster} width={width} />
      <View style={styles.heroRow}>
        <Poster src={poster} title={title} kind={kind} width={118} elevated rounded={radius.lg} />
        <View style={styles.heroText}>
          <Text variant="mediaTitle" numberOfLines={3} accessibilityRole="header" style={styles.titleShadow}>
            {title}
          </Text>
          {facts.some(Boolean) && (
            <Text variant="label" tone="mutedForeground" style={styles.figures}>
              {facts.filter(Boolean).join(' · ')}
            </Text>
          )}
          {(cleanCert !== '' || (rating ?? 0) > 0) && (
            <View style={styles.pills}>
              {cleanCert !== '' && (
                <View style={styles.certBadge}>
                  <Text variant="caption" tone="foreground" style={styles.certText}>
                    {cleanCert}
                  </Text>
                </View>
              )}
              {(rating ?? 0) > 0 && <RatingBadge rating={rating!} />}
            </View>
          )}
          <StatusLabel status={status} wrap />
          {progress !== undefined && <ProgressBar percent={progress} label="Download progress" />}
        </View>
      </View>
    </View>
  )
}

// Genres and credits from title metadata, shown when present.
export function MetadataDetails({ metadata }: { metadata: Pick<Title, 'genres' | 'directors' | 'cast'> }) {
  const genres = (metadata.genres ?? []).filter(Boolean)
  const directors = (metadata.directors ?? []).filter(Boolean)
  const cast = (metadata.cast ?? []).filter(Boolean)
  if (genres.length === 0 && directors.length === 0 && cast.length === 0) return null
  return (
    <View style={styles.metaDetails}>
      {genres.length > 0 && (
        <View style={styles.tags}>
          {genres.slice(0, 6).map((genre) => (
            <TagPill key={genre} label={genre} />
          ))}
        </View>
      )}
      {(directors.length > 0 || cast.length > 0) && (
        <List>
          {directors.length > 0 && <ListRow title="Directed by" subtitle={directors.join(', ')} wrap />}
          {cast.length > 0 && <ListRow title="Starring" subtitle={cast.slice(0, 5).join(', ')} wrap />}
        </List>
      )}
    </View>
  )
}

export function PlayButton({ target, title }: { target: Parameters<typeof playerHref>[0]; title: string }) {
  const router = useRouter()
  const supported = usePlaybackSupported()
  return (
    <View style={styles.play}>
      <Button
        label="Play"
        accessibilityLabel={`Play ${title}`}
        icon={<Icon ios="play.fill" android="play_arrow" size={15} tone="primaryForeground" />}
        busy={supported === undefined}
        disabled={supported !== 'supported'}
        onPress={() => router.push(playerHref(target))}
      />
      {supported && supported !== 'supported' && (
        <Text variant="label" tone="mutedForeground">
          {supported === 'denied'
            ? 'Your account is not allowed to play from the library.'
            : supported === 'forbidden'
              ? 'This server streams only to a phone signed in with a password or pairing code, not with an API token.'
              : 'This Constellarr server can’t stream to the app yet.'}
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

export function SwitchRow({ title, subtitle, value, onChange }: { title: string; subtitle?: string; value: boolean; onChange: (value: boolean) => void }) {
  return <ListRow title={title} subtitle={subtitle} trailing={<Switch value={value} onValueChange={onChange} trackColor={{ true: colors.success }} accessibilityLabel={title} />} />
}

export function ActionRow({ title, busy, onPress }: { title: string; busy?: boolean; onPress: () => void }) {
  return <ListRow title={title} onPress={onPress} disabled={busy} trailing={busy ? <ActivityIndicator color={colors.mutedForeground} /> : undefined} />
}

// A write that failed stays on screen with the reason until the next attempt.
export function Failure({ title, error }: { title: string; error: unknown }) {
  return error ? (
    <Callout tone="danger" title={title}>
      {describeError(error).note}
    </Callout>
  ) : null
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
export function FileSection({ kind, id, files }: { kind: VideoKind; id: string; files: MediaFile[] }) {
  const video = useSubtitles(kind, id).data?.video
  const streams = useStreams(kind, id, video && `${video.rootId}:${video.path}`).data ?? []
  const audio = streamSummary(streams, 'audio')
  const embedded = streamSummary(streams, 'subtitle')
  // With several copies, say which one the streams belong to.
  const of = files.length > 1 && video ? ` in ${fileName(video.path)}` : ''
  return (
    <Section title={files.length > 1 ? 'Files' : 'File'}>
      <List>
        {files.map((file) => (
          <ListRow
            key={`${file.rootId}:${file.path}`}
            wrap
            title={fileName(file.path)}
            subtitle={[file.quality || 'Unknown quality', formatBytes(file.size), `added ${formatDate(file.importedAt)}`, file.missing && 'not found on disk'].filter(Boolean).join(' · ')}
          />
        ))}
        {audio ? <ListRow wrap title={`Audio${of}`} subtitle={audio} /> : null}
        {embedded ? <ListRow wrap title={`Subtitles${of || ' in the file'}`} subtitle={embedded} /> : null}
      </List>
    </Section>
  )
}

export function HistorySection({ query, only }: { query: UseQueryResult<HistoryEntry[]>; only?: (entry: HistoryEntry) => boolean }) {
  return (
    <Section title="History">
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
                  subtitle={entry.message ? sentence(entry.message) : undefined}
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
    </Section>
  )
}

const styles = StyleSheet.create({
  hero: {
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.xxl + space.sm,
    paddingBottom: space.lg,
    overflow: 'hidden',
    backgroundColor: colors.card,
  },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.lg, zIndex: 2 },
  heroText: { flex: 1, minWidth: 0, gap: space.xs + 2 },
  titleShadow: {
    textShadowColor: 'rgba(0,0,0,0.65)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  figures: { fontVariant: ['tabular-nums'] },
  pills: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, flexWrap: 'wrap' },
  certBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: 'rgba(10,10,11,0.55)',
  },
  certText: { fontWeight: '700' },
  metaDetails: { gap: space.md },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs + 2 },
  section: { gap: space.md },
  play: { gap: space.xs },
  playIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7, transform: [{ scale: 0.94 }] },
})
