import { Image } from 'expo-image'
import { useState, type ReactNode } from 'react'
import { FlatList, PixelRatio, Pressable, ScrollView, StyleSheet, View } from 'react-native'

import { useApi } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Icon } from '@/ui/icon'
import { artworkSource, Poster, type MediaKind } from '@/ui/poster'
import { ProgressBar } from '@/ui/progress'
import { Pulse } from '@/ui/pulse'
import { SectionHeader } from '@/ui/section-header'
import { toneColor, type Status } from '@/ui/status'
import { Text } from '@/ui/text'

export const railPosterWidth = 132

const scrims = {
  hero: 'linear-gradient(180deg, rgba(10,10,11,0.28) 0%, rgba(10,10,11,0) 24%, rgba(10,10,11,0) 46%, rgba(10,10,11,0.72) 76%, #0a0a0b 100%)',
  card: `linear-gradient(180deg, rgba(20,20,22,0) 45%, ${colors.card} 100%)`,
}

// Backdrop artwork filling its parent; scrim melts its foot into the screen or into a card.
// Upgrades TMDB w780 backdrops to w1280 on sharp screens and falls back to a blurred poster on failure.
export function BackdropArtwork({ backdrop, poster, width, scrim = 'hero' }: { backdrop?: string | null; poster?: string | null; width: number; scrim?: 'hero' | 'card' | 'none' }) {
  const { authorized } = useApi()
  const [failed, setFailed] = useState<string>()
  const pixels = width * PixelRatio.get()
  const sharp = backdrop && pixels > 780 ? backdrop.replace('/api/v1/tmdb-image/w780/', '/api/v1/tmdb-image/w1280/') : backdrop
  const landscape = artworkSource(authorized, sharp, pixels)
  const showLandscape = landscape && failed !== landscape.uri
  const fallback = !showLandscape ? artworkSource(authorized, poster, 128) : null
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.backdropBase]}>
      {showLandscape ? (
        <Image source={landscape} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" transition={250} onError={() => setFailed(landscape.uri)} />
      ) : fallback ? (
        <Image source={fallback} style={[StyleSheet.absoluteFill, styles.blurredPoster]} contentFit="cover" blurRadius={28} transition={250} />
      ) : null}
      {scrim !== 'none' && <View style={[StyleSheet.absoluteFill, { backgroundImage: scrims[scrim] }]} />}
    </View>
  )
}

// Horizontal row of selectable pill chips (for filters or genre/keyword tags).
export function ChipRow<T extends string>({ options, value, onChange, bleed = true }: { options: { value: T; label: string; count?: number }[]; value: T; onChange: (value: T) => void; bleed?: boolean }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={bleed && styles.bleed} contentContainerStyle={[styles.chipRow, bleed && styles.chipRowBleed]}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable key={option.value} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => onChange(option.value)} style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed]}>
            <Text variant="label" tone={selected ? 'primaryForeground' : 'foreground'} style={styles.chipLabel}>
              {option.label}
            </Text>
            {option.count !== undefined && (
              <Text variant="caption" tone={selected ? 'primaryForeground' : 'mutedForeground'} style={[styles.figures, selected && styles.chipCountSelected]}>
                {option.count}
              </Text>
            )}
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

// A poster with its title, and its status or a detail under it; a check marks what the library has.
export function PosterTile({
  title,
  subtitle,
  poster,
  kind = 'movie',
  width = railPosterWidth,
  status,
  inLibrary = false,
  progress,
  onPress,
}: {
  title: string
  subtitle?: string
  poster?: string | null
  kind?: MediaKind
  width?: number
  status?: Status | null
  inLibrary?: boolean
  progress?: number
  onPress?: () => void
}) {
  const height = Math.round(width * 1.5)
  const posterRadius = width >= 120 ? radius.lg : radius.md
  const showStatusLine = Boolean(status) && !inLibrary
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[title, status?.label, subtitle].filter(Boolean).join(', ')} disabled={!onPress} onPress={onPress} style={({ pressed }) => [styles.tile, { width }, pressed && styles.tilePressed]}>
      <View style={[styles.posterSlot, { width, height, borderRadius: posterRadius }]}>
        <Poster src={poster} title={title} kind={kind} width={width} rounded={posterRadius} />
        {inLibrary && (
          <View pointerEvents="none" style={styles.ownedBadge}>
            <Icon ios="checkmark" android="check" size={11} tone="success" />
          </View>
        )}
        {progress !== undefined && (
          <View pointerEvents="none" style={styles.overlayBottom}>
            <ProgressBar percent={progress} active flush label={`${title} progress`} />
          </View>
        )}
      </View>
      <View style={styles.tileMeta}>
        <Text variant="label" numberOfLines={1} style={styles.tileTitle}>
          {title}
        </Text>
        {showStatusLine && status ? (
          <View style={styles.tileStatus}>
            {status.live && <Pulse style={[styles.liveDot, { backgroundColor: colors[toneColor[status.tone]] }]} />}
            <Text variant="caption" numberOfLines={1} style={[styles.tileStatusText, { color: colors[toneColor[status.tone]] }]}>
              {status.label}
            </Text>
          </View>
        ) : subtitle ? (
          <Text variant="caption" tone="faintForeground" numberOfLines={1} style={styles.figures}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </Pressable>
  )
}

// Edge-to-edge horizontal rail under its heading; an empty title leaves the heading to whatever is above.
export function MediaRail<T>({ title, action, items, keyOf, render, gap = space.md }: { title: string; action?: ReactNode; items: T[]; keyOf: (item: T, index: number) => string; render: (item: T, index: number) => ReactNode; gap?: number }) {
  return (
    <View style={styles.railSection}>
      {(title !== '' || action) && <SectionHeader title={title} action={action} />}
      <FlatList horizontal data={items} keyExtractor={keyOf} renderItem={({ item, index }) => <>{render(item, index)}</>} showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={[styles.railContent, { gap }]} />
    </View>
  )
}

const styles = StyleSheet.create({
  backdropBase: { backgroundColor: colors.card, overflow: 'hidden' },
  blurredPoster: { transform: [{ scale: 1.15 }], opacity: 0.78 },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  figures: { fontVariant: ['tabular-nums'] },
  bleed: { marginHorizontal: -space.lg },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  chipRowBleed: { paddingHorizontal: space.lg },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 34,
    paddingHorizontal: space.md + 2,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipLabel: { fontWeight: '600' },
  chipCountSelected: { opacity: 0.72 },
  pressed: { opacity: 0.72 },
  railSection: { gap: space.md },
  railContent: { paddingHorizontal: space.lg },
  tile: { gap: space.xs + 2 },
  tilePressed: { opacity: 0.84, transform: [{ scale: 0.97 }] },
  posterSlot: {
    position: 'relative',
    overflow: 'hidden',
    boxShadow: '0 8px 20px rgba(0, 0, 0, 0.42)',
  },
  ownedBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(10,10,11,0.78)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(48,209,88,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlayBottom: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  tileMeta: { gap: 2 },
  tileTitle: { fontWeight: '600', color: colors.foreground },
  tileStatus: { flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  tileStatusText: { flexShrink: 1, fontVariant: ['tabular-nums'], fontWeight: '600' },
})
