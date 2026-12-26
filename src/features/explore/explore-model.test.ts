import type { ExploreCard, ExploreRow } from '@/api/discovery'
import { curateExplore, filterCards, leading, topGenres, uniqueCards } from '@/features/explore/explore-model'

const card = (patch: Partial<ExploreCard> & { tmdbId: number; title: string }): ExploreCard => ({
  mediaType: 'movie',
  overview: '',
  poster: '/api/v1/tmdb-image/w342/p.jpg',
  backdrop: '/api/v1/tmdb-image/w780/b.jpg',
  rating: 7.2,
  ...patch,
})

describe('curateExplore', () => {
  it('leads with a pictured title that is still to get, keeps the weekly order and any extra rows', () => {
    const owned = card({ tmdbId: 1, title: 'Owned Hit', rating: 8.8, libraryId: 'm-1' })
    const noBackdrop = card({ tmdbId: 11, title: 'No Backdrop', backdrop: '', rating: 7.4 })
    const asked = card({ tmdbId: 2, title: 'Asked For', mediaType: 'tv', rating: 8.5, requestId: 'r-1' })
    const fresh = card({ tmdbId: 3, title: 'Fresh', rating: 7.9 })
    const popular = card({ tmdbId: 4, title: 'Popular Film', rating: 8.1 })
    const ownedGem = card({ tmdbId: 6, title: 'Owned Classic', rating: 9.2, libraryId: 'm-2' })
    const soon = card({ tmdbId: 7, title: 'Next Summer' })
    const streamed = card({ tmdbId: 9, title: 'Stream Hit', rating: 7.8 })
    const extra = card({ tmdbId: 10, title: 'Award Pick', rating: 8.4 })
    const rows: ExploreRow[] = [
      { id: 'trending-week', title: 'Trending This Week', cards: [owned, noBackdrop, asked, fresh] },
      { id: 'popular-movies', title: 'Popular Movies', cards: [owned, popular, ownedGem] },
      { id: 'upcoming', title: 'Upcoming', cards: [soon] },
      { id: 'netflix', title: 'Top on Netflix', cards: [streamed] },
      { id: 'max', title: 'Top on HBO Max', cards: [] },
      { id: 'critics', title: 'Festival Picks', cards: [extra] },
    ]

    const curated = curateExplore(rows)
    expect(curated.feature).toBe(fresh)
    expect(curated.topTen).toEqual([owned, noBackdrop, asked, fresh])
    expect(curated.trendingDay).toEqual([])
    expect(curated.upcoming).toEqual([soon])
    expect(curated.streamingRows.map((row) => row.id)).toEqual(['netflix'])
    expect(curated.extraRows.map((row) => row.id)).toEqual(['critics'])
    // Critically acclaimed leaves out what the top of the page shows and what the library has, highest-rated first.
    expect(curated.gems).toEqual([extra, popular, streamed])
  })

  it('leads with what it has when every title is owned, has no wide picture, or the week’s list is missing', () => {
    const owned = card({ tmdbId: 1, title: 'Owned', libraryId: 'm-1' })
    const plain = card({ tmdbId: 2, title: 'Plain', backdrop: '' })
    expect(leading([plain, owned])).toBe(owned)
    expect(leading([plain])).toBe(plain)
    expect(leading([])).toBeNull()
    expect(curateExplore([{ id: 'popular-movies', title: 'Popular Movies', cards: [owned] }]).feature).toBe(owned)
  })

  it('derives top genres per media filter and filters catalogue cards accurately', () => {
    const cards = uniqueCards([
      card({ tmdbId: 1, title: 'A', mediaType: 'movie', genres: ['Sci-Fi', 'Drama'] }),
      card({ tmdbId: 1, title: 'A dup', mediaType: 'movie', genres: ['Sci-Fi'] }),
      card({ tmdbId: 2, title: 'B', mediaType: 'movie', genres: ['Sci-Fi', 'Action'] }),
      card({ tmdbId: 3, title: 'C', mediaType: 'tv', genres: ['Drama', 'Comedy'] }),
    ])

    expect(topGenres(cards, 'all')).toEqual(['Drama', 'Sci-Fi', 'Action', 'Comedy'])
    expect(topGenres(cards, 'movie')).toEqual(['Sci-Fi', 'Action', 'Drama'])
    expect(topGenres(cards, 'tv')).toEqual(['Comedy', 'Drama'])
    expect(filterCards(cards, 'movie', 'Sci-Fi').map((item) => item.tmdbId)).toEqual([1, 2])
    expect(filterCards(cards, 'all', 'Drama').map((item) => item.tmdbId)).toEqual([1, 3])
    expect(filterCards(cards, 'all', '')).toEqual([])
  })
})
