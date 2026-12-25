import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { UseQueryResult } from '@tanstack/react-query'
import { RefreshControl } from 'react-native'

import { ApiError } from '@/api/client'
import type { FavouriteItem } from '@/api/jellyfin'
import type { Album, Artist } from '@/api/music'

import { MusicFavourites } from './music-favourites'

jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default)
jest.mock('@/ui/poster', () => ({ Poster: () => null, posterGrid: () => ({ columns: 3, width: 100, gap: 12 }) }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@/session/session', () => ({ useApi: () => ({}), useSession: () => ({ can: () => true }) }))
jest.mock('@/features/library/queries', () => ({ ...jest.requireActual('@/features/library/queries'), usePlaybackSupported: () => 'supported' }))
const mockFavourites = { data: [] as FavouriteItem[] | null, error: null as unknown, isError: false }
const mockPlay = jest.fn(async (..._args: unknown[]) => undefined)
jest.mock('@/player', () => ({
  useMusic: () => ({ play: mockPlay }),
  useFavourite: () => true,
  useToggleFavourite: () => jest.fn(), useAccount: () => () => null,
  useFavouriteItems: () => ({ query: { ...mockFavourites, isFetching: false, refetch: jest.fn() }, show: jest.fn() }),
}))
// Jellyfin's album jbN holds Constellarr's album bN.
jest.mock('@/api/music', () => ({ ...jest.requireActual('@/api/music'), musicPlayback: jest.fn(async () => Array.from({ length: 600 }, (_, i) => ({ albumId: `b${i + 1}`, artistId: 'a1', itemId: `jb${i + 1}` }))) }))

const album = (i: number) => ({ id: `b${i}`, artistId: 'a1', artistName: 'Band', title: `Album ${i}`, musicBrainzId: '', coverPath: '', size: 1, status: 'available', type: 'album', monitored: true, releaseDate: '', error: '' }) as Album
const artists = { data: [{ id: 'a1', albums: Array.from({ length: 600 }, (_, i) => album(i + 1)) } as Artist], isError: false, error: null, isFetching: false, refetch: jest.fn() } as unknown as UseQueryResult<Artist[]>
const songs = (count: number): FavouriteItem[] => Array.from({ length: count }, (_, i) => ({ Id: `s${i}`, Type: 'Audio', Name: `Song ${i}`, AlbumId: 'jb1' }))

async function open() {
  const { QueryClient, QueryClientProvider } = jest.requireActual('@tanstack/react-query')
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  await render(
    <QueryClientProvider client={queries}>
      <MusicFavourites artists={artists} header={null} refreshControl={<RefreshControl refreshing={false} />} />
    </QueryClientProvider>,
  )
  return queries
}

describe('Favourites', () => {
  it('mounts only the songs in view of a long list', async () => {
    Object.assign(mockFavourites, { data: songs(2000), error: null, isError: false })
    const queries = await open()
    await screen.findByText('Song 0')
    const shown = screen.getAllByLabelText(/^More for Song/).length
    expect(shown).toBeGreaterThan(0)
    expect(shown).toBeLessThan(100)
    expect(screen.queryByText('Showing what was loaded before.')).toBeNull()
    queries.clear()
  })

  it('mounts only the albums in view of a long list', async () => {
    Object.assign(mockFavourites, { data: Array.from({ length: 600 }, (_, i): FavouriteItem => ({ Id: `jb${i + 1}`, Type: 'MusicAlbum' })), error: null, isError: false })
    const queries = await open()
    await screen.findByText('Album 1')
    const shown = screen.getAllByLabelText(/^Album \d+, Band/).length
    expect(shown).toBeGreaterThan(0)
    expect(shown).toBeLessThan(100)
    queries.clear()
  })

  it('plays from a tapped song with the page’s signal, so a start still loading ends with the page', async () => {
    Object.assign(mockFavourites, { data: songs(3), error: null, isError: false })
    const queries = await open()
    await fireEvent.press(await screen.findByText('Song 1'))
    await waitFor(() => expect(mockPlay).toHaveBeenCalledWith([expect.objectContaining({ key: 's0' }), expect.objectContaining({ key: 's1' }), expect.objectContaining({ key: 's2' })], { index: 1, signal: expect.any(AbortSignal) }))
    queries.clear()
  })

  it('keeps what was loaded when a refresh fails, and says so', async () => {
    Object.assign(mockFavourites, { data: songs(3), error: new ApiError('network', 'Jellyfin could not be reached.'), isError: true })
    const queries = await open()
    await screen.findByText('Song 2')
    expect(screen.getByText('Showing what was loaded before.')).toBeTruthy()
    expect(screen.getByText('Can’t reach the server')).toBeTruthy()
    queries.clear()
  })
})
