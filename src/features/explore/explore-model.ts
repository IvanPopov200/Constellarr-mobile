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

export type EditorSpotlight = { card: ExploreCard; tag: 'Movie of the Moment' | 'Series to Binge' }
export type HeroSlide = { card: ExploreCard; rank?: number }

export type CuratedExplore = {
  allCards: ExploreCard[]
  heroSlides: HeroSlide[]
  topTen: ExploreCard[]
  trendingDay: ExploreCard[]
  duo: EditorSpotlight[]
  streamingRows: StreamingRow[]
  popularMovies: ExploreCard[]
  popularTV: ExploreCard[]
  upcomingLead: ExploreCard | null
  upcomingRest: ExploreCard[]
  gems: ExploreCard[]
  extraRows: ExploreRow[]
}

// Curates the Explore rows into editorial sections without repeating the same lead titles everywhere.
export function curateExplore(rows: ExploreRow[]): CuratedExplore {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const allCards = uniqueCards(rows.flatMap((row) => row.cards))
  const trendingWeek = byId.get('trending-week')?.cards ?? []
  const trendingDay = byId.get('trending-day')?.cards ?? []
  const popularMovies = byId.get('popular-movies')?.cards ?? []
  const popularTV = byId.get('popular-tv')?.cards ?? []
  const upcoming = byId.get('upcoming')?.cards ?? []
  const streamingRows = rows.filter((row): row is StreamingRow => isStreamingRow(row.id) && row.cards.length > 0)
  const extraRows = rows.filter((row) => !standardRows.has(row.id) && !isStreamingRow(row.id) && row.cards.length > 0)

  // Preserve original weekly ranks when skipping backdrop-less titles; fallback slides carry no weekly rank.
  const heroPool: HeroSlide[] =
    trendingWeek.length > 0 ? trendingWeek.map((card, index) => ({ card, rank: index + 1 })) : allCards.map((card) => ({ card }))
  const withBackdrop = heroPool.filter(({ card }) => Boolean(card.backdrop))
  const heroSlides = (withBackdrop.length >= 3 ? withBackdrop : heroPool).slice(0, 6)
  const heroKeys = new Set(heroSlides.map(({ card }) => cardKey(card)))

  const topTen = trendingWeek.slice(0, 10)

  const featuredMovie =
    popularMovies.find((card) => Boolean(card.backdrop) && !heroKeys.has(cardKey(card))) ??
    popularMovies.find((card) => Boolean(card.backdrop)) ??
    popularMovies[0]
  const featuredTV =
    popularTV.find((card) => Boolean(card.backdrop) && !heroKeys.has(cardKey(card))) ??
    popularTV.find((card) => Boolean(card.backdrop)) ??
    popularTV[0]

  const duo: EditorSpotlight[] = []
  if (featuredMovie) duo.push({ card: featuredMovie, tag: 'Movie of the Moment' })
  if (featuredTV) duo.push({ card: featuredTV, tag: 'Series to Binge' })

  const upcomingLead = upcoming.find((card) => Boolean(card.backdrop)) ?? upcoming[0] ?? null
  const upcomingRest = upcomingLead ? upcoming.filter((card) => cardKey(card) !== cardKey(upcomingLead)) : upcoming

  const gems = allCards
    .filter((card) => card.rating >= 7.5 && !card.libraryId && !heroKeys.has(cardKey(card)))
    .sort((a, b) => b.rating - a.rating || a.title.localeCompare(b.title))
    .slice(0, 16)

  return {
    allCards,
    heroSlides,
    topTen,
    trendingDay,
    duo,
    streamingRows,
    popularMovies,
    popularTV,
    upcomingLead,
    upcomingRest,
    gems,
    extraRows,
  }
}
