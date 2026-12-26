import { useRouter } from 'expo-router'
import { Pressable, StyleSheet, View } from 'react-native'

import type { ExploreCard, ExploreRow } from '@/api/discovery'
import { cardStatus } from '@/features/explore/state'
import { radius, space } from '@/theme/tokens'
import { MediaRail, PosterTile } from '@/ui/cinematic'
import { Poster } from '@/ui/poster'
import { exploreCardHref } from '@/ui/routes'
import { Text } from '@/ui/text'

// A library title opens its library page; anything else opens its Explore title page.
export const cardHref = exploreCardHref

export function CardTile({ card, width }: { card: ExploreCard; width?: number }) {
  const router = useRouter()
  return (
    <PosterTile
      title={card.title}
      subtitle={[card.year ? String(card.year) : card.mediaType === 'movie' ? 'Movie' : 'Series', card.rating > 0 && `★ ${card.rating.toFixed(1)}`].filter(Boolean).join(' · ')}
      poster={card.poster}
      kind={card.mediaType}
      width={width}
      status={cardStatus(card)}
      inLibrary={card.libraryStatus === 'available'}
      progress={card.libraryStatus === 'downloading' ? card.progress : undefined}
      onPress={() => router.push(cardHref(card))}
    />
  )
}

const keyOf = (card: ExploreCard) => `${card.mediaType}-${card.tmdbId}`

export function Rail({ row }: { row: ExploreRow }) {
  return <MediaRail title={row.title} items={row.cards} keyOf={keyOf} render={(card) => <CardTile card={card} />} />
}

const ranked = { width: 108, numeral: 104 }

// The week's ten, each poster leaning on its place in the list.
export function TopTen({ cards }: { cards: ExploreCard[] }) {
  const router = useRouter()
  return (
    <MediaRail
      title="Top 10 this week"
      items={cards}
      keyOf={keyOf}
      gap={space.sm}
      render={(card, index) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[`Number ${index + 1}, ${card.title}`, cardStatus(card)?.label].filter(Boolean).join(', ')}
          onPress={() => router.push(cardHref(card))}
          style={({ pressed }) => [styles.ranked, pressed && styles.pressed]}>
          <Text allowFontScaling={false} style={[styles.numeral, index > 8 && styles.double]}>
            {index + 1}
          </Text>
          <View style={styles.poster}>
            <Poster src={card.poster} title={card.title} kind={card.mediaType} width={ranked.width} rounded={radius.lg} />
          </View>
        </Pressable>
      )}
    />
  )
}

const styles = StyleSheet.create({
  ranked: { flexDirection: 'row', alignItems: 'flex-end' },
  numeral: { minWidth: 58, marginRight: -12, marginBottom: -6, textAlign: 'center', fontSize: ranked.numeral, lineHeight: ranked.numeral, fontWeight: '800', letterSpacing: -4, color: '#545458' },
  double: { letterSpacing: -10 },
  poster: { borderRadius: radius.lg, boxShadow: '-6px 0 18px rgba(0, 0, 0, 0.5)' },
  pressed: { opacity: 0.84, transform: [{ scale: 0.97 }] },
})
