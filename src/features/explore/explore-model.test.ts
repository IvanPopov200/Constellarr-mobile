import type { ExploreCard, ExploreRow } from '@/api/discovery'
import { curateExplore, filterCards, topGenres, uniqueCards } from '@/features/explore/explore-model'

const card = (patch: Partial<ExploreCard> & { tmdbId: number; title: string }): ExploreCard => ({
  mediaType: 'movie',
  overview: '',
  poster: '/api/v1/tmdb-image/w342/p.jpg',
  backdrop: '/api/v1/tmdb-image/w780/b.jpg',
  rating: 7.2,
  ...patch,
})

describe('curateExplore', () => {
  it('builds editorial sections, preserves weekly ranks when skipping missing backdrops, and preserves extra rows', () => {
    const heroMovie = card({ tmdbId: 1, title: 'Hero Film', rating: 8.8, genres: ['Sci-Fi', 'Drama'] })
    const noBackdrop = card({ tmdbId: 11, title: 'No Backdrop', backdrop: '', rating: 7.4 })
    const secondHero = card({ tmdbId: 2, title: 'Hero Series', mediaType: 'tv', rating: 8.5, genres: ['Drama'] })
    const thirdHero = card({ tmdbId: 3, title: 'Third Hero', rating: 7.9, genres: ['Action'] })
    const momentMovie = card({ tmdbId: 4, title: 'Moment Film', rating: 8.1, genres: ['Thriller', 'Drama'] })
    const bingeShow = card({ tmdbId: 5, title: 'Binge Show', mediaType: 'tv', rating: 8.3, genres: ['Sci-Fi'] })
    const ownedGem = card({ tmdbId: 6, title: 'Owned Classic', rating: 9.2, libraryId: 'm-1', genres: ['Drama'] })
    const upcomingLead = card({ tmdbId: 7, title: 'Next Summer', backdrop: '/api/v1/tmdb-image/w780/u.jpg', genres: ['Action'] })
    const upcomingOther = card({ tmdbId: 8, title: 'Later Fall', backdrop: '', genres: ['Comedy'] })
    const netflixHit = card({ tmdbId: 9, title: 'Stream Hit', rating: 7.8, genres: ['Sci-Fi'] })
    const extraCard = card({ tmdbId: 10, title: 'Award Pick', rating: 8.4 })

    const rows: ExploreRow[] = [
      { id: 'trending-week', title: 'Trending This Week', cards: [heroMovie, noBackdrop, secondHero, thirdHero] },
      { id: 'trending-day', title: 'Trending Today', cards: [momentMovie] },
      { id: 'popular-movies', title: 'Popular Movies', cards: [heroMovie, momentMovie, ownedGem] },
      { id: 'popular-tv', title: 'Popular TV', cards: [secondHero, bingeShow] },
      { id: 'upcoming', title: 'Upcoming', cards: [upcomingOther, upcomingLead] },
      { id: 'netflix', title: 'Top on Netflix', cards: [netflixHit] },
      { id: 'max', title: 'Top on HBO Max', cards: [] },
      { id: 'critics', title: 'Festival Picks', cards: [extraCard] },
    ]

    const curated = curateExplore(rows)
    expect(curated.heroSlides.map(({ card: item, rank }) => [item.tmdbId, rank])).toEqual([
      [1, 1],
      [2, 3],
      [3, 4],
    ])
    expect(curated.topTen.map((item) => item.tmdbId)).toEqual([1, 11, 2, 3])
    expect(curated.duo).toEqual([
      { card: momentMovie, tag: 'Movie of the Moment' },
      { card: bingeShow, tag: 'Series to Binge' },
    ])
    expect(curated.upcomingLead?.tmdbId).toBe(7)
    expect(curated.upcomingRest.map((item) => item.tmdbId)).toEqual([8])
    expect(curated.streamingRows.map((row) => row.id)).toEqual(['netflix'])
    expect(curated.extraRows.map((row) => row.id)).toEqual(['critics'])
    // Critically acclaimed excludes hero slides and titles already in the library, sorted highest-rated first.
    expect(curated.gems.map((item) => item.tmdbId)).toEqual([10, 5, 4, 9])

    // Fallback slides without trending-week omit weekly ranks.
    const fallback = curateExplore([{ id: 'popular-movies', title: 'Popular Movies', cards: [momentMovie] }])
    expect(fallback.heroSlides).toEqual([{ card: momentMovie }])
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
