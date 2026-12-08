import { createClient } from '@/api/client'
import { artworkSource, posterGrid } from '@/ui/poster'

const { authorized } = createClient({ serverURL: 'http://nas:8080/base', token: 'ctlr_secret' })

describe('artworkSource', () => {
  it('asks the server for a thumbnail at the rendered pixel width, with credentials', () => {
    expect(artworkSource(authorized, '/api/v1/music/albums/7/cover', 359.4)).toEqual({ uri: 'http://nas:8080/base/api/v1/music/albums/7/cover?w=360', headers: { Authorization: 'Bearer ctlr_secret' } })
    expect(artworkSource(authorized, '/api/v1/movie-poster?imdbId=tt0111161', 192)?.uri).toBe('http://nas:8080/base/api/v1/movie-poster?imdbId=tt0111161&w=192')
  })

  it('never asks for more than the largest cached thumbnail, so a wide poster does not download the original', () => {
    expect(artworkSource(authorized, '/api/v1/music/albums/7/cover', 450)?.uri).toBe('http://nas:8080/base/api/v1/music/albums/7/cover?w=384')
  })

  it('keeps pre-sized TMDB images full resolution when wider than 384 px, and thumbnails them when small', () => {
    expect(artworkSource(authorized, '/api/v1/tmdb-image/w1280/hero.jpg', 1170)).toEqual({
      uri: 'http://nas:8080/base/api/v1/tmdb-image/w1280/hero.jpg',
      headers: { Authorization: 'Bearer ctlr_secret' },
    })
    expect(artworkSource(authorized, '/api/v1/tmdb-image/w342/poster.jpg', 240)?.uri).toBe('http://nas:8080/base/api/v1/tmdb-image/w342/poster.jpg?w=240')
  })

  it('never sends the token to another host', () => {
    expect(artworkSource(authorized, 'https://image.example/poster.jpg', 192)).toEqual({ uri: 'https://image.example/poster.jpg' })
  })

  it.each(['', null, undefined, 'poster.jpg'])('has no artwork for %p', (src) => {
    expect(artworkSource(authorized, src, 192)).toBeNull()
  })
})

describe('posterGrid', () => {
  it('keeps at least three columns on a narrow phone and fills the width', () => {
    expect(posterGrid(320)).toEqual({ columns: 3, width: 88, gap: 12 })
    const { columns, width, gap } = posterGrid(1024)
    expect(columns).toBeGreaterThan(3)
    expect(columns * width + (columns - 1) * gap).toBeLessThanOrEqual(1024 - 32)
  })
})
