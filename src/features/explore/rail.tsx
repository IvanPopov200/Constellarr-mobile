import { Link, type Href } from 'expo-router'
import { FlatList, Pressable, StyleSheet, View } from 'react-native'

import type { ExploreCard, ExploreRow } from '@/api/discovery'
import { cardStatus } from '@/features/explore/state'
import { space } from '@/theme/tokens'
import { Poster } from '@/ui/poster'
import { routes } from '@/ui/routes'
import { SectionHeader } from '@/ui/section-header'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

const width = 112

// A library title opens its library page; anything else opens its Explore title page.
export const cardHref = (card: ExploreCard): Href =>
  card.libraryId ? (card.mediaType === 'movie' ? routes.movie(card.libraryId) : routes.series(card.libraryId)) : routes.exploreTitle(card.mediaType, card.tmdbId)

function Card({ card }: { card: ExploreCard }) {
  const status = cardStatus(card)
  return (
    <Link href={cardHref(card)} asChild>
      <Pressable accessibilityRole="button" accessibilityLabel={card.title} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
        <Poster src={card.poster} title={card.title} kind={card.mediaType} width={width} />
        <Text variant="label" numberOfLines={1} style={styles.title}>
          {card.title}
        </Text>
        {status ? <StatusLabel status={status} /> : <Text variant="label" tone="faintForeground">{card.year ? String(card.year) : card.mediaType === 'movie' ? 'Movie' : 'Series'}</Text>}
      </Pressable>
    </Link>
  )
}

// One titled horizontal rail of posters, bleeding to the screen edges inside the standard gutter.
export function Rail({ row }: { row: ExploreRow }) {
  return (
    <View style={styles.rail}>
      <SectionHeader title={row.title} />
      <FlatList
        horizontal
        data={row.cards}
        keyExtractor={(card) => `${card.mediaType}-${card.tmdbId}`}
        renderItem={({ item }) => <Card card={item} />}
        showsHorizontalScrollIndicator={false}
        style={styles.list}
        contentContainerStyle={styles.content}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  rail: { gap: space.sm },
  list: { marginHorizontal: -space.lg },
  content: { paddingHorizontal: space.lg, gap: space.md },
  card: { width, gap: space.xs },
  pressed: { opacity: 0.7 },
  title: { fontWeight: '600', marginTop: space.xs },
})
