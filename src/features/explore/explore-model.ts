import type { ExploreCard, ExploreRow, TitleType } from '@/api/discovery'

export type MediaFilter = 'all' | TitleType

export type ServiceMeta = { name: string; color: string }

export const streamingServices = {
  netflix: { name: 'Netflix', color: '#e50914' },
  'prime-video': { name: 'Prime Video', color: '#00a8e1' },
  'disney-plus': { name: 'Disney+', color: '#3b82f6' },
  max: { name: 'HBO Max', color: '#a855f7' },
  'apple-tv': { name: 'Apple TV+', color: '#f5f5f7' },
  hulu: { name: 'Hulu', color: '#1ce783' },
  'paramount-plus': { name: 'Paramount+', color: '#2563eb' },
  peacock: { name: 'Peacock', color: '#facc15' },
} as const satisfies Record<string, ServiceMeta>

export type StreamingServiceId = keyof typeof streamingServices
export type StreamingRow = ExploreRow & { id: StreamingServiceId }

const standardRows = new Set(['trending-week', 'trending-day', 'popular-movies', 'popular-tv', 'upcoming'])

export const cardKey = (card: Pick<ExploreCard, 'mediaType' | 'tmdbId'>) => `${card.mediaType}-${card.tmdbId}`

export const isStreamingRow = (id: string): id is StreamingServiceId => Object.hasOwn(streamingServices, id)

export function uniqueCards(cards: ExploreCard[]): ExploreCard[] {
  const seen = new Set<string>()
  return cards.filter((card) => {
    const key = cardKey(card)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// Top genres derived from the loaded catalogue so filter pills always reflect live results.
export function topGenres(allCards: ExploreCard[], filter: MediaFilter, limit = 10): string[] {
  const counts = new Map<string, number>()
  for (const card of allCards) {
    if (filter !== 'all' && card.mediaType !== filter) continue
    for (const genre of card.genres ?? []) {
      const name = genre.trim()
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name]) => name)
}

export function filterCards(allCards: ExploreCard[], media: MediaFilter, genre: string): ExploreCard[] {
  if (media === 'all' && !genre) return []
  return allCards.filter((card) => {
    if (media !== 'all' && card.mediaType !== media) return false
    if (genre && !(card.genres ?? []).includes(genre)) return false
    return true
  })
}

export type CuratedExplore = {
  allCards: ExploreCard[]
  feature: ExploreCard | null
  topTen: ExploreCard[]
  trendingDay: ExploreCard[]
  streamingRows: StreamingRow[]
  popularMovies: ExploreCard[]
  popularTV: ExploreCard[]
  upcoming: ExploreCard[]
  gems: ExploreCard[]
  extraRows: ExploreRow[]
}

// The title a page leads with: one with a wide picture, and still to get if there is one.
export const leading = (cards: ExploreCard[]) => {
  const pictured = cards.filter((card) => Boolean(card.backdrop))
  return pictured.find((card) => !card.libraryId && !card.requestId) ?? pictured[0] ?? cards[0] ?? null
}

// Sorts the Explore rows into the sections the page shows.
export function curateExplore(rows: ExploreRow[]): CuratedExplore {
  const cardsOf = (id: string) => rows.find((row) => row.id === id)?.cards ?? []
  const allCards = uniqueCards(rows.flatMap((row) => row.cards))
  const trendingWeek = cardsOf('trending-week')
  const topTen = trendingWeek.slice(0, 10)
  const feature = leading(trendingWeek.length > 0 ? trendingWeek : allCards)
  const shown = new Set([...topTen, ...(feature ? [feature] : [])].map(cardKey))
  return {
    allCards,
    feature,
    topTen,
    trendingDay: cardsOf('trending-day'),
    streamingRows: rows.filter((row): row is StreamingRow => isStreamingRow(row.id) && row.cards.length > 0),
    popularMovies: cardsOf('popular-movies'),
    popularTV: cardsOf('popular-tv'),
    upcoming: cardsOf('upcoming'),
    gems: allCards
      .filter((card) => card.rating >= 7.5 && !card.libraryId && !shown.has(cardKey(card)))
      .sort((a, b) => b.rating - a.rating || a.title.localeCompare(b.title))
      .slice(0, 16),
    extraRows: rows.filter((row) => !standardRows.has(row.id) && !isStreamingRow(row.id) && row.cards.length > 0),
  }
}
