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

const heroScrim = 'linear-gradient(180deg, rgba(10,10,11,0.34) 0%, rgba(10,10,11,0.08) 28%, rgba(10,10,11,0.68) 68%, #0a0a0b 100%)'
const cardScrim = 'linear-gradient(180deg, rgba(10,10,11,0.18) 0%, rgba(10,10,11,0.10) 32%, rgba(10,10,11,0.78) 76%, rgba(10,10,11,0.96) 100%)'

// Full-bleed backdrop artwork with a dark vignette gradient that melts into the screen canvas.
// Upgrades TMDB w780 backdrops to w1280 on sharp screens and falls back to a blurred poster on failure.
export function BackdropArtwork({
  backdrop,
  poster,
  width,
  framed = false,
}: {
  backdrop?: string | null
  poster?: string | null
  width: number
  framed?: boolean
}) {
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
        <Image
          source={landscape}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          contentPosition="top"
          transition={250}
          onError={() => setFailed(landscape.uri)}
        />
      ) : fallback ? (
        <Image source={fallback} style={[StyleSheet.absoluteFill, styles.blurredPoster]} contentFit="cover" blurRadius={28} transition={250} />
      ) : null}
      <View style={[StyleSheet.absoluteFill, { backgroundImage: framed ? cardScrim : heroScrim }]} />
    </View>
  )
}

// Compact frosted dark pill for labels overlaid on artwork (ratings, eyebrows, badges).
export function GlassPill({ children, highlight = false }: { children: ReactNode; highlight?: boolean }) {
  return <View style={[styles.glassPill, highlight && styles.glassPillHighlight]}>{children}</View>
}

export function RatingBadge({ rating }: { rating: number }) {
  if (!(rating > 0)) return null
  return (
    <GlassPill>
      <Icon ios="star.fill" android="star" size={10} tone="hueMovies" />
      <Text variant="caption" style={styles.figures}>
        {rating.toFixed(1)}
      </Text>
    </GlassPill>
  )
}

// Compact status badge overlaid on a poster corner, preserving the shared status vocabulary and live dot.
export function StatusBadge({ status }: { status: Status }) {
  const color = colors[toneColor[status.tone]]
  return (
    <GlassPill>
      {status.live && <Pulse style={[styles.liveDot, { backgroundColor: color }]} />}
      <Text variant="caption" numberOfLines={1} style={[styles.badgeText, { color }]}>
        {status.label}
      </Text>
    </GlassPill>
  )
}

// Horizontal row of selectable pill chips (for filters or genre/keyword tags).
export function ChipRow<T extends string>({
  options,
  value,
  onChange,
  bleed = true,
}: {
  options: { value: T; label: string; count?: number }[]
  value: T
  onChange: (value: T) => void
  bleed?: boolean
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={bleed && styles.bleed}
      contentContainerStyle={[styles.chipRow, bleed && styles.chipRowBleed]}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed]}>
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

// Passive pill tag for genres, certifications, and keywords.
export function TagPill({ label }: { label: string }) {
  return (
    <View style={styles.tag}>
      <Text variant="caption" tone="mutedForeground">
        {label}
      </Text>
    </View>
  )
}

// Poster card with optional frosted corner status, rating pill, flush progress bar, or Netflix-style rank numeral.
export function PosterTile({
  title,
  subtitle,
  poster,
  kind = 'movie',
  width = railPosterWidth,
  status,
  inLibrary = false,
  rating,
  progress,
  rank,
  accessibilityLabel,
  onPress,
}: {
  title: string
  subtitle?: string
  poster?: string | null
  kind?: MediaKind
  width?: number
  status?: Status | null
  inLibrary?: boolean
  rating?: number
  progress?: number
  rank?: number
  accessibilityLabel?: string
  onPress?: () => void
}) {
  const height = Math.round(width * 1.5)
  const posterRadius = width >= 120 ? radius.lg : radius.md
  const showStatusLine = Boolean(status) && !inLibrary
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? [title, status?.label, subtitle].filter(Boolean).join(', ')}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, rank !== undefined && styles.rankedTile, { width: rank !== undefined ? width + 24 : width }, pressed && styles.tilePressed]}>
      <View style={[styles.artworkWrap, rank !== undefined && styles.rankedArtwork]}>
        {rank !== undefined && (
          <View pointerEvents="none" style={styles.rankWrap}>
            <Text style={[styles.rankText, rank >= 10 && styles.rankDouble]}>{rank}</Text>
          </View>
        )}
        <View style={[styles.posterSlot, { width, height, borderRadius: posterRadius }]}>
          <Poster src={poster} title={title} kind={kind} width={width} rounded={posterRadius} />
          {(inLibrary || (rating ?? 0) > 0) && (
            <View pointerEvents="none" style={styles.overlayTop}>
              <View style={styles.overlayLeft}>
                {inLibrary ? (
                  <View style={styles.ownedBadge}>
                    <Icon ios="checkmark" android="check" size={11} tone="success" />
                  </View>
                ) : null}
              </View>
              {(rating ?? 0) > 0 ? <RatingBadge rating={rating!} /> : null}
            </View>
          )}
          {progress !== undefined && (
            <View pointerEvents="none" style={styles.overlayBottom}>
              <ProgressBar percent={progress} active flush label={`${title} progress`} />
            </View>
          )}
        </View>
      </View>
      <View style={[styles.tileMeta, rank !== undefined && styles.rankedMeta]}>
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

// Edge-to-edge horizontal poster rail under a bold SectionHeader.
export function MediaRail<T>({
  title,
  action,
  items,
  keyOf,
  render,
  gap = space.md,
}: {
  title: string
  action?: ReactNode
  items: T[]
  keyOf: (item: T, index: number) => string
  render: (item: T, index: number) => ReactNode
  gap?: number
}) {
  return (
    <View style={styles.railSection}>
      <SectionHeader title={title} action={action} />
      <FlatList
        horizontal
        data={items}
        keyExtractor={keyOf}
        renderItem={({ item, index }) => <>{render(item, index)}</>}
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={[styles.railContent, { gap }]}
      />
    </View>
  )
}

// Cinematic spotlight card used at the top of Home and Explore.
export function Billboard({
  eyebrow,
  title,
  logo,
  meta,
  summary,
  backdrop,
  poster,
  kind = 'movie',
  rating,
  status,
  progress,
  width,
  height = 388,
  framed = false,
  actions,
  onPress,
}: {
  eyebrow?: string
  title: string
  logo?: string
  meta?: string
  summary?: string
  backdrop?: string | null
  poster?: string | null
  kind?: MediaKind
  rating?: number
  status?: Status | null
  progress?: number
  width: number
  height?: number
  framed?: boolean
  actions?: ReactNode
  onPress?: () => void
}) {
  const { authorized } = useApi()
  const logoSource = artworkSource(authorized, logo, 220 * PixelRatio.get())
  const hasLandscape = Boolean(backdrop)
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={onPress ? title : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.billboard,
        framed ? styles.billboardFramed : styles.billboardBleed,
        { minHeight: height },
        pressed && onPress && styles.billboardPressed,
      ]}>
      <BackdropArtwork backdrop={backdrop} poster={poster} width={width} framed={framed} />
      <View style={styles.billboardTop}>
        {eyebrow ? (
          <GlassPill highlight>
            <Text variant="caption" style={styles.eyebrowText}>
              {eyebrow}
            </Text>
          </GlassPill>
        ) : (
          <View />
        )}
        <View style={styles.billboardBadges}>
          {status ? <StatusBadge status={status} /> : null}
          {(rating ?? 0) > 0 ? <RatingBadge rating={rating!} /> : null}
        </View>
      </View>

      {!hasLandscape && poster ? (
        <View style={styles.billboardCenterArt} pointerEvents="none">
          <Poster src={poster} title={title} kind={kind} width={116} elevated rounded={radius.lg} />
        </View>
      ) : null}

      <View style={styles.billboardBottom}>
        {logoSource ? (
          <Image source={logoSource} style={styles.logo} contentFit="contain" contentPosition="left bottom" accessibilityLabel={title} />
        ) : (
          <Text variant="heroTitle" numberOfLines={2} style={styles.heroShadow}>
            {title}
          </Text>
        )}
        {meta ? (
          <Text variant="label" tone="mutedForeground" numberOfLines={1} style={styles.figures}>
            {meta}
          </Text>
        ) : null}
        {summary ? (
          <Text variant="label" numberOfLines={2} style={styles.summary}>
            {summary}
          </Text>
        ) : null}
        {progress !== undefined ? <ProgressBar percent={progress} active label={`${title} progress`} /> : null}
        {actions ? <View style={styles.billboardActions}>{actions}</View> : null}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  backdropBase: { backgroundColor: colors.card, overflow: 'hidden' },
  blurredPoster: { transform: [{ scale: 1.15 }], opacity: 0.78 },
  glassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.full,
    backgroundColor: 'rgba(10,10,11,0.74)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
    maxWidth: '100%',
  },
  glassPillHighlight: {
    backgroundColor: 'rgba(245,245,247,0.14)',
    borderColor: 'rgba(255,255,255,0.24)',
  },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  badgeText: { flexShrink: 1, fontWeight: '600', fontVariant: ['tabular-nums'] },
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
  tag: {
    paddingHorizontal: space.sm + 2,
    paddingVertical: 4,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  railSection: { gap: space.md },
  railContent: { paddingHorizontal: space.lg },
  tile: { gap: space.xs + 2 },
  rankedTile: { overflow: 'visible' },
  tilePressed: { opacity: 0.84, transform: [{ scale: 0.97 }] },
  artworkWrap: { position: 'relative' },
  rankedArtwork: { paddingLeft: 24 },
  rankWrap: {
    position: 'absolute',
    left: -3,
    bottom: -6,
    zIndex: 2,
  },
  rankText: {
    fontSize: 60,
    lineHeight: 60,
    fontWeight: '900',
    letterSpacing: -3,
    color: colors.foreground,
    textShadowColor: 'rgba(0,0,0,0.92)',
    textShadowOffset: { width: 0, height: 3 },
    textShadowRadius: 10,
  },
  rankDouble: { fontSize: 50, lineHeight: 54, letterSpacing: -4 },
  posterSlot: {
    position: 'relative',
    overflow: 'hidden',
    boxShadow: '0 8px 20px rgba(0, 0, 0, 0.42)',
  },
  ownedBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(10,10,11,0.78)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(48,209,88,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlayTop: {
    position: 'absolute',
    top: 6,
    left: 6,
    right: 6,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 4,
  },
  overlayLeft: { flexShrink: 1, minWidth: 0 },
  overlayBottom: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  tileMeta: { gap: 2 },
  rankedMeta: { paddingLeft: 24 },
  tileTitle: { fontWeight: '600', color: colors.foreground },
  tileStatus: { flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  tileStatusText: { flexShrink: 1, fontVariant: ['tabular-nums'], fontWeight: '600' },
  billboard: {
    position: 'relative',
    justifyContent: 'space-between',
    overflow: 'hidden',
    backgroundColor: colors.card,
  },
  billboardBleed: {
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.lg,
  },
  billboardFramed: {
    borderRadius: radius.xxl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    padding: space.lg,
    boxShadow: '0 16px 36px rgba(0, 0, 0, 0.5)',
  },
  billboardPressed: { opacity: 0.92 },
  billboardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, zIndex: 2 },
  billboardBadges: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, flexShrink: 1 },
  eyebrowText: { fontWeight: '700', color: colors.foreground },
  billboardCenterArt: { alignItems: 'center', justifyContent: 'center', marginVertical: space.xs },
  billboardBottom: { gap: space.sm, zIndex: 2 },
  logo: { width: 220, height: 64 },
  heroShadow: {
    textShadowColor: 'rgba(0,0,0,0.65)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 10,
  },
  summary: { color: 'rgba(245,245,247,0.82)', lineHeight: 18 },
  billboardActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xs },
})
