import { useRouter } from 'expo-router'

import type { ExploreRow } from '@/api/discovery'
import { cardStatus } from '@/features/explore/state'
import { MediaRail, PosterTile } from '@/ui/cinematic'
import { exploreCardHref } from '@/ui/routes'

// A library title opens its library page; anything else opens its Explore title page.
export const cardHref = exploreCardHref

// One titled horizontal rail of posters; ranked renders Netflix-style Top 10 numerals beside the first ten cards.
export function Rail({ row, ranked = false }: { row: ExploreRow; ranked?: boolean }) {
  const router = useRouter()
  const items = ranked ? row.cards.slice(0, 10) : row.cards
  return (
    <MediaRail
      title={row.title}
      items={items}
      keyOf={(card) => `${card.mediaType}-${card.tmdbId}`}
      render={(card, index) => (
        <PosterTile
          title={card.title}
          subtitle={card.year ? String(card.year) : card.mediaType === 'movie' ? 'Movie' : 'Series'}
          poster={card.poster}
          kind={card.mediaType}
          status={cardStatus(card)}
          inLibrary={card.libraryStatus === 'available'}
          rating={card.rating}
          progress={card.libraryStatus === 'downloading' ? card.progress : undefined}
          rank={ranked ? index + 1 : undefined}
          onPress={() => router.push(cardHref(card))}
        />
      )}
    />
  )
}
