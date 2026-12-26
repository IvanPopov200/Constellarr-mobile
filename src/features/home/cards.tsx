import { useRouter } from 'expo-router'
import type { ReactNode } from 'react'
import { Linking, Pressable, StyleSheet, View } from 'react-native'

import type { JellyfinItem } from '@/api/home'
import { coverPath, type Album } from '@/api/music'
import type { Arrival } from '@/features/home/home-model'
import { playerHref } from '@/player'
import { colors, radius, space } from '@/theme/tokens'
import { useBackdrop } from '@/ui/backdrop'
import { Button } from '@/ui/button'
import { BackdropArtwork } from '@/ui/cinematic'
import { Hero } from '@/ui/hero'
import { Icon } from '@/ui/icon'
import { headline, type NeedsYou } from '@/ui/needs-you'
import { Poster } from '@/ui/poster'
import { ProgressBar } from '@/ui/progress'
import { RoundButton } from '@/ui/round-button'
import { routes } from '@/ui/routes'
import { Text } from '@/ui/text'
import { episodeLabel, jellyfinHref, jellyfinTarget, timeLeft, watchedPercent } from '@/ui/watching'

const heroHeight = 456
const wide = { width: 212, height: 132 }
const tall = 156

const joined = (...parts: string[]) => parts.filter(Boolean).join(' · ')

// Plays a matched film or episode here; otherwise opens the closest page there is, in the library or on Jellyfin.
function useOpen(item: JellyfinItem) {
  const router = useRouter()
  const target = jellyfinTarget(item)
  const page = jellyfinHref(item)
  if (target) return { play: true, page, open: () => router.push(playerHref(target)) }
  if (page) return { play: false, page, open: () => router.push(page) }
  return { play: false, page, open: item.url ? () => void Linking.openURL(item.url) : undefined }
}

// The film or episode to go on with, over the whole width.
export function WatchHero({ item, paused, imdbId, top }: { item: JellyfinItem; paused: boolean; imdbId?: string; top: ReactNode }) {
  const router = useRouter()
  const backdrop = useBackdrop(item.mediaType, imdbId)
  const { play, page, open } = useOpen(item)
  const percent = watchedPercent(item)
  const note = joined(episodeLabel(item), item.episodeTitle ?? '', timeLeft(item))
  return (
    <Hero title={item.title} backdrop={backdrop} poster={item.image} kind={item.mediaType} height={heroHeight} top={top}>
      {note ? (
        <Text numberOfLines={1} style={styles.heroNote}>
          {note}
        </Text>
      ) : null}
      {paused && percent > 0 && (
        <View style={styles.heroProgress}>
          <ProgressBar percent={percent} active={false} label={`${item.title} watched`} />
        </View>
      )}
      <View style={styles.heroActions}>
        <View style={styles.grow}>
          <Button
            label={play ? (paused ? 'Resume' : 'Play') : page ? 'Open in library' : 'Open in Jellyfin'}
            accessibilityLabel={`${paused ? 'Resume' : 'Play'} ${item.title}`}
            disabled={!open}
            icon={play ? <Icon ios="play.fill" android="play_arrow" size={15} tone="primaryForeground" /> : undefined}
            onPress={open}
          />
        </View>
        {play && page ? <RoundButton label={`About ${item.title}`} ios="info" android="info" onPress={() => router.push(page)} /> : null}
      </View>
    </Hero>
  )
}

// With nothing under way, the newest arrival leads.
export function ArrivalHero({ arrival, top }: { arrival: Arrival; top: ReactNode }) {
  const router = useRouter()
  const backdrop = useBackdrop(arrival.kind === 'tv' ? 'tv' : 'movie', arrival.imdbId)
  return (
    <Hero title={arrival.title} backdrop={backdrop} poster={arrival.poster} kind={arrival.kind} height={heroHeight} top={top}>
      <Text numberOfLines={1} style={styles.heroNote}>
        {joined('New in your library', arrival.note)}
      </Text>
      <View style={styles.heroActions}>
        <View style={styles.grow}>
          <Button label={arrival.kind === 'music' ? 'Open album' : 'Open'} accessibilityLabel={`Open ${arrival.title}`} onPress={() => router.push(arrival.href)} />
        </View>
      </View>
    </Hero>
  )
}

// One line for everything that waits for the person, which Activity lists.
export function NeedsLine({ waiting }: { waiting: NeedsYou }) {
  const router = useRouter()
  if (waiting.count === 0) return null
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Opens Activity" onPress={() => router.navigate(routes.activity)} style={({ pressed }) => [styles.needs, pressed && styles.pressed]}>
      <View style={styles.dot} />
      <Text numberOfLines={2} style={styles.needsText}>
        {headline(waiting)}
      </Text>
      <Text variant="label" tone="mutedForeground" style={styles.review}>
        Review
      </Text>
      <Icon ios="chevron.right" android="chevron_right" size={13} tone="faintForeground" />
    </Pressable>
  )
}

function Card({ label, title, note, width, onPress, children }: { label?: string; title: string; note: string; width: number; onPress?: () => void; children: ReactNode }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label ?? [title, note].filter(Boolean).join(', ')} disabled={!onPress} onPress={onPress} style={({ pressed }) => [{ width }, pressed && styles.cardPressed]}>
      {children}
      <Text variant="label" numberOfLines={1} style={styles.cardTitle}>
        {title}
      </Text>
      <Text variant="label" tone="mutedForeground" numberOfLines={1}>
        {note}
      </Text>
    </Pressable>
  )
}

// A film or episode as a wide still; without one, its poster over its own blur.
export function WatchCard({ item, paused, imdbId }: { item: JellyfinItem; paused: boolean; imdbId?: string }) {
  const backdrop = useBackdrop(item.mediaType, imdbId)
  const { open } = useOpen(item)
  const percent = watchedPercent(item)
  const episode = episodeLabel(item)
  const note = paused ? joined(episode, timeLeft(item)) || 'In progress' : episode ? `Next up: ${episode}` : 'Next up'
  return (
    <Card title={item.title} note={note} width={wide.width} onPress={open}>
      <View style={styles.still}>
        <BackdropArtwork backdrop={backdrop?.replace('/w1280/', '/w780/')} poster={item.image} width={wide.width} scrim="none" />
        {!backdrop && <Poster src={item.image} title={item.title} kind={item.mediaType} width={68} rounded={radius.md} />}
        {paused && percent > 0 && (
          <View style={styles.stillProgress}>
            <ProgressBar percent={percent} active={false} label={`${item.title} watched`} />
          </View>
        )}
      </View>
    </Card>
  )
}

export function AlbumCard({ album }: { album: Album }) {
  const router = useRouter()
  return (
    <Card title={album.title} note={album.artistName} width={wide.height} onPress={() => router.push(routes.album(album.id))}>
      <Poster src={coverPath(album)} title={album.title} kind="music" width={wide.height} rounded={radius.lg} />
    </Card>
  )
}

export function ArrivalCard({ arrival }: { arrival: Arrival }) {
  const router = useRouter()
  const width = arrival.kind === 'music' ? tall : tall / 1.5
  return (
    <Card title={arrival.title} note={arrival.note} width={width} onPress={() => router.push(arrival.href)}>
      <Poster src={arrival.poster} title={arrival.title} kind={arrival.kind} width={width} rounded={radius.lg} />
    </Card>
  )
}

const styles = StyleSheet.create({
  heroNote: { fontSize: 14, lineHeight: 19, fontWeight: '500', color: 'rgba(245,245,247,0.84)', fontVariant: ['tabular-nums'] },
  heroProgress: { paddingTop: space.sm },
  heroActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm + 2, paddingTop: space.sm },
  grow: { flex: 1 },
  needs: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.signal },
  needsText: { flex: 1, fontSize: 14, fontWeight: '500' },
  review: { fontSize: 14, lineHeight: 19 },
  pressed: { opacity: 0.7 },
  cardPressed: { opacity: 0.84, transform: [{ scale: 0.97 }] },
  cardTitle: { fontSize: 13, lineHeight: 18, fontWeight: '500', paddingTop: space.sm },
  still: { ...wide, borderRadius: radius.lg + 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  stillProgress: { position: 'absolute', left: 10, right: 10, bottom: 10 },
})
