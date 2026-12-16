import { useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { FlatList, Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'

import type { ExploreCard } from '@/api/discovery'
import { cardKey, streamingServices, type EditorSpotlight, type HeroSlide, type StreamingRow } from '@/features/explore/explore-model'
import { cardHref, Rail } from '@/features/explore/rail'
import { RequestButton } from '@/features/explore/request-button'
import { canRequest, cardStatus } from '@/features/explore/state'
import { useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { BackdropArtwork, Billboard, MediaRail, PosterTile, RatingBadge, StatusBadge } from '@/ui/cinematic'
import { Icon } from '@/ui/icon'
import { posterGrid } from '@/ui/poster'
import { SectionHeader } from '@/ui/section-header'
import { Text } from '@/ui/text'

const cardMeta = (card: ExploreCard) =>
  [card.year ? String(card.year) : null, card.mediaType === 'movie' ? 'Movie' : 'Series', ...(card.genres ?? []).slice(0, 2)].filter(Boolean).join(' · ')

function SpotlightActions({ card }: { card: ExploreCard }) {
  const router = useRouter()
  const { can } = useSession()
  const href = cardHref(card)
  const requestable = canRequest(card, can)
  return (
    <>
      {card.libraryId ? (
        <View style={styles.actionGrow}>
          <Button
            label="Open in library"
            size="sm"
            pill
            icon={<Icon ios="play.fill" android="play_arrow" size={14} tone="primaryForeground" />}
            onPress={() => router.push(href)}
          />
        </View>
      ) : requestable ? (
        <View style={styles.actionGrow}>
          <RequestButton card={card} compact pill />
        </View>
      ) : (
        <View style={styles.actionGrow}>
          <Button
            label="View title"
            size="sm"
            pill
            icon={<Icon ios="sparkles" android="auto_awesome" size={14} tone="primaryForeground" />}
            onPress={() => router.push(href)}
          />
        </View>
      )}
      {!card.libraryId && requestable && (
        <Button label="Details" variant="glass" size="sm" pill onPress={() => router.push(href)} />
      )}
    </>
  )
}

export function SpotlightCarousel({ slides, eyebrow }: { slides: HeroSlide[]; eyebrow?: string }) {
  const router = useRouter()
  const { width } = useWindowDimensions()
  const [index, setIndex] = useState(0)
  const listRef = useRef<FlatList<HeroSlide>>(null)
  const height = Math.min(448, Math.max(368, Math.round(width * 0.94)))
  const activeIndex = index < slides.length ? index : 0

  const onMomentumEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width <= 0) return
    const next = Math.round(event.nativeEvent.contentOffset.x / width)
    setIndex(Math.max(0, Math.min(slides.length - 1, next)))
  }

  const jumpTo = (target: number) => {
    setIndex(target)
    listRef.current?.scrollToIndex({ index: target, animated: true })
  }

  return (
    <View style={styles.carouselWrap}>
      <FlatList
        ref={listRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        data={slides}
        keyExtractor={({ card }) => cardKey(card)}
        onMomentumScrollEnd={onMomentumEnd}
        getItemLayout={(_, itemIndex) => ({ length: width, offset: width * itemIndex, index: itemIndex })}
        renderItem={({ item: { card, rank } }) => (
          <View style={{ width }}>
            <View style={styles.slideInner}>
              <Billboard
                eyebrow={eyebrow ?? (rank ? `#${rank} Trending This Week` : 'Featured')}
                title={card.title}
                meta={cardMeta(card)}
                summary={card.overview}
                backdrop={card.backdrop}
                poster={card.poster}
                kind={card.mediaType}
                rating={card.rating}
                status={cardStatus(card)}
                width={width}
                height={height}
                onPress={() => router.push(cardHref(card))}
                actions={<SpotlightActions card={card} />}
              />
            </View>
          </View>
        )}
      />
      {slides.length > 1 && (
        <View style={styles.dots}>
          {slides.map(({ card }, dotIndex) => (
            <Pressable
              key={cardKey(card)}
              accessibilityRole="button"
              accessibilityLabel={`Show ${card.title}`}
              accessibilityState={{ selected: dotIndex === activeIndex }}
              hitSlop={10}
              onPress={() => jumpTo(dotIndex)}
              style={[styles.dot, dotIndex === activeIndex && styles.dotActive]}
            />
          ))}
        </View>
      )}
    </View>
  )
}

export function LandscapeRail({ title, cards }: { title: string; cards: ExploreCard[] }) {
  const router = useRouter()
  const { width } = useWindowDimensions()
  const cardWidth = Math.min(316, Math.max(256, Math.round(width * 0.76)))
  const cardHeight = Math.round((cardWidth * 9) / 16)

  return (
    <MediaRail
      title={title}
      items={cards}
      keyOf={cardKey}
      render={(card) => {
        const status = cardStatus(card)
        const meta = [card.mediaType === 'movie' ? 'Movie' : 'Series', card.year ? String(card.year) : null, card.genres?.[0] ?? null].filter(Boolean).join(' · ')
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[card.title, status?.label, meta].filter(Boolean).join(', ')}
            onPress={() => router.push(cardHref(card))}
            style={({ pressed }) => [styles.landscapeCard, { width: cardWidth, height: cardHeight }, pressed && styles.pressed]}>
            <BackdropArtwork backdrop={card.backdrop} poster={card.poster} width={cardWidth} framed />
            <View style={styles.landscapeTop}>
              <RatingBadge rating={card.rating} />
              {status ? <StatusBadge status={status} /> : null}
            </View>
            <View style={styles.landscapeBottom}>
              {meta ? (
                <Text variant="caption" tone="mutedForeground" numberOfLines={1} style={styles.figures}>
                  {meta}
                </Text>
              ) : null}
              <Text variant="section" numberOfLines={1}>
                {card.title}
              </Text>
              {card.overview ? (
                <Text variant="caption" numberOfLines={1} style={styles.landscapeSummary}>
                  {card.overview}
                </Text>
              ) : null}
            </View>
          </Pressable>
        )
      }}
    />
  )
}

export function EditorialSpotlights({ items }: { items: EditorSpotlight[] }) {
  const router = useRouter()
  const { width } = useWindowDimensions()
  if (items.length === 0) return null
  const wide = width >= 700 && items.length > 1
  const cardWidth = wide ? Math.floor((width - space.lg * 2 - space.md) / 2) : width - space.lg * 2

  return (
    <View style={[styles.duo, wide && styles.duoWide]}>
      {items.map(({ card, tag }) => (
        <View key={cardKey(card)} style={wide ? styles.duoItem : undefined}>
          <Billboard
            framed
            eyebrow={tag}
            title={card.title}
            meta={cardMeta(card)}
            summary={card.overview}
            backdrop={card.backdrop}
            poster={card.poster}
            kind={card.mediaType}
            rating={card.rating}
            status={cardStatus(card)}
            width={cardWidth}
            height={244}
            onPress={() => router.push(cardHref(card))}
            actions={<SpotlightActions card={card} />}
          />
        </View>
      ))}
    </View>
  )
}

export function CinemaBanner({ card, eyebrow }: { card: ExploreCard; eyebrow: string }) {
  const router = useRouter()
  const { width } = useWindowDimensions()
  return (
    <Billboard
      framed
      eyebrow={eyebrow}
      title={card.title}
      meta={cardMeta(card)}
      summary={card.overview}
      backdrop={card.backdrop}
      poster={card.poster}
      kind={card.mediaType}
      rating={card.rating}
      status={cardStatus(card)}
      width={width - space.lg * 2}
      height={264}
      onPress={() => router.push(cardHref(card))}
      actions={<SpotlightActions card={card} />}
    />
  )
}

export function StreamingHub({ rows }: { rows: StreamingRow[] }) {
  const router = useRouter()
  const { width } = useWindowDimensions()
  const [selectedId, setSelectedId] = useState('')
  const [showAll, setShowAll] = useState(false)

  if (rows.length === 0) return null
  const active = rows.find((row) => row.id === selectedId) ?? rows[0]
  const meta = streamingServices[active.id]
  const lead = active.cards[0]
  const rest = active.cards.slice(1)

  return (
    <View style={styles.hub}>
      <SectionHeader
        title="Top on streaming"
        action={
          rows.length > 1 ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setShowAll((value) => !value)}
              style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}>
              <Text variant="label" tone="mutedForeground" style={styles.toggleText}>
                {showAll ? 'Compact' : `All ${rows.length}`}
              </Text>
            </Pressable>
          ) : undefined
        }
      />

      {showAll ? (
        <View style={styles.allServices}>
          {rows.map((row) => (
            <Rail key={row.id} row={row} />
          ))}
        </View>
      ) : (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.serviceRow}>
            {rows.map((row) => {
              const info = streamingServices[row.id]
              const selected = row.id === active.id
              return (
                <Pressable
                  key={row.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setSelectedId(row.id)}
                  style={({ pressed }) => [styles.servicePill, selected && styles.servicePillSelected, pressed && styles.pressed]}>
                  <View style={[styles.serviceDot, { backgroundColor: info.color }]} />
                  <Text variant="label" tone={selected ? 'primaryForeground' : 'foreground'} style={styles.serviceLabel}>
                    {info.name}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>

          {lead ? (
            <Billboard
              framed
              eyebrow={`#1 on ${meta.name}`}
              title={lead.title}
              meta={cardMeta(lead)}
              summary={lead.overview}
              backdrop={lead.backdrop}
              poster={lead.poster}
              kind={lead.mediaType}
              rating={lead.rating}
              status={cardStatus(lead)}
              width={width - space.lg * 2}
              height={232}
              onPress={() => router.push(cardHref(lead))}
              actions={<SpotlightActions card={lead} />}
            />
          ) : null}

          {rest.length > 0 ? <Rail row={{ id: `${active.id}-more`, title: `More on ${meta.name}`, cards: rest }} /> : null}
        </>
      )}
    </View>
  )
}

export function FilteredGrid({ label, cards, onReset }: { label: string; cards: ExploreCard[]; onReset: () => void }) {
  const router = useRouter()
  const { width } = useWindowDimensions()
  const grid = posterGrid(width)
  const hero = cards.filter((card) => Boolean(card.backdrop)).slice(0, 5)

  return (
    <View style={styles.filtered}>
      {hero.length > 0 ? <SpotlightCarousel key={`${label}-hero`} slides={hero.map((card) => ({ card }))} eyebrow={`Featured ${label}`} /> : null}
      <View style={styles.filteredHeader}>
        <Text variant="heading" style={styles.figures}>
          {label}{' '}
          <Text variant="label" tone="mutedForeground" style={styles.figures}>
            {cards.length}
          </Text>
        </Text>
        <Button label="Reset filters" size="sm" variant="outline" pill onPress={onReset} />
      </View>
      <View style={[styles.grid, { gap: grid.gap }]}>
        {cards.map((card) => (
          <PosterTile
            key={cardKey(card)}
            title={card.title}
            subtitle={card.year ? String(card.year) : card.mediaType === 'movie' ? 'Movie' : 'Series'}
            poster={card.poster}
            kind={card.mediaType}
            width={grid.width}
            status={cardStatus(card)}
            inLibrary={card.libraryStatus === 'available'}
            rating={card.rating}
            progress={card.libraryStatus === 'downloading' ? card.progress : undefined}
            onPress={() => router.push(cardHref(card))}
          />
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  carouselWrap: { marginHorizontal: -space.lg },
  slideInner: { paddingHorizontal: space.lg },
  actionGrow: { flex: 1 },
  dots: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: space.xs },
  dot: { width: 6, height: 6, borderRadius: radius.full, backgroundColor: 'rgba(255,255,255,0.22)' },
  dotActive: { width: 20, backgroundColor: colors.foreground },
  landscapeCard: {
    borderRadius: radius.xl,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    justifyContent: 'space-between',
    padding: space.md,
  },
  landscapeTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.xs, zIndex: 2 },
  landscapeBottom: { gap: 2, zIndex: 2 },
  landscapeSummary: { color: 'rgba(245,245,247,0.75)' },
  duo: { gap: space.md },
  duoWide: { flexDirection: 'row' },
  duoItem: { flex: 1 },
  hub: { gap: space.md },
  bleed: { marginHorizontal: -space.lg },
  serviceRow: { paddingHorizontal: space.lg, gap: space.sm },
  servicePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 36,
    paddingHorizontal: space.md + 2,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  servicePillSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  serviceDot: { width: 8, height: 8, borderRadius: 4 },
  serviceLabel: { fontWeight: '600' },
  toggle: { paddingVertical: 4, paddingHorizontal: space.xs },
  toggleText: { fontWeight: '600' },
  allServices: { gap: space.xl },
  filtered: { gap: space.lg },
  filteredHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  figures: { fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
})
