import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { Alert, type AlertButton } from 'react-native'

import { ApiError } from '@/api/client'
import type { Job } from '@/api/downloads'
import { album as loadAlbum, grabRelease, searchAlbum, searchAlbumAutomatically, type Album, type MusicRelease } from '@/api/music'

import { AlbumScreen } from './album-screen'

let mockCanWrite = true

jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/ui/poster', () => ({ Poster: () => null, artworkSource: () => null }))
jest.mock('@/ui/screen', () => ({ Screen: ({ children }: { children: ReactNode }) => children }))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))
jest.mock('@/session/session', () => ({ useApi: () => ({}), useSession: () => ({ can: (perm: string) => perm !== 'library.write' || mockCanWrite }) }))
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'alb-1' }),
  useRouter: () => ({ push: jest.fn() }),
}))
jest.mock('@/api/music', () => ({
  ...jest.requireActual('@/api/music'),
  album: jest.fn(),
  searchAlbum: jest.fn(),
  searchAlbumAutomatically: jest.fn(),
  grabRelease: jest.fn(),
}))

const sampleAlbum: Album = {
  id: 'alb-1',
  artistId: 'art-1',
  artistName: 'Björk',
  musicBrainzId: '',
  title: 'Homogenic',
  year: 1997,
  releaseDate: '1997-09-22',
  type: 'album',
  monitored: true,
  profileId: 'standard',
  rootId: 'r1',
  tracks: [],
  files: [],
  format: '',
  score: 0,
  size: 0,
  coverPath: '',
  status: 'wanted',
  error: '',
  addedAt: '',
  updatedAt: '',
  lastSearchAt: null,
}

const pressAlert = (label: string) => {
  const calls = jest.mocked(Alert.alert).mock.calls
  const buttons = calls[calls.length - 1][2] as AlertButton[]
  return buttons.find((button) => button.text === label)?.onPress?.()
}

async function open() {
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity } } })
  const invalidate = jest.spyOn(queries, 'invalidateQueries')
  const rendered = await render(
    <QueryClientProvider client={queries}>
      <AlbumScreen />
    </QueryClientProvider>,
  )
  return { queries, invalidate, ...rendered }
}

beforeEach(() => {
  mockCanWrite = true
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  jest.mocked(loadAlbum).mockResolvedValue(sampleAlbum)
  jest.mocked(searchAlbum).mockReset()
  jest.mocked(searchAlbumAutomatically).mockReset()
  jest.mocked(grabRelease).mockReset()
})

afterEach(() => jest.restoreAllMocks())

describe('AlbumScreen automatic search', () => {
  it('confirms and calls the single automatic search endpoint on 202 grabbed, invalidating album and downloads', async () => {
    const picked: MusicRelease = {
      id: 'rel-1',
      title: 'Bjork - Homogenic FLAC',
      size: 400 * 1024 ** 2,
      published: '',
      source: 'NZBGeek',
      artist: 'Björk',
      album: 'Homogenic',
      year: 1997,
      decision: { format: 'flac', bitrateKbps: 0, lossless: true, media: '', score: 10, rank: 1, allowed: true, upgrade: false, reasons: null, overridable: false },
    }
    jest.mocked(searchAlbumAutomatically).mockResolvedValue({
      grabbed: picked,
      job: { id: 'job-1', title: picked.title } as Job,
      considered: 3,
      failures: [],
    })
    const { invalidate, queries, unmount } = await open()

    await fireEvent.press(await screen.findByText('Search automatically'))
    expect(Alert.alert).toHaveBeenCalledWith(
      'Search automatically for Homogenic?',
      expect.stringContaining('immediately start downloading the best release'),
      expect.any(Array),
      expect.anything(),
    )
    await act(async () => void pressAlert('Search and download'))

    expect(searchAlbumAutomatically).toHaveBeenCalledTimes(1)
    expect(searchAlbum).not.toHaveBeenCalled()
    expect(grabRelease).not.toHaveBeenCalled()
    await screen.findByText('Download started')
    await screen.findByText(/Bjork - Homogenic FLAC \(FLAC · 400 MB · NZBGeek\) is now queued to download\./)
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['music'] })
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['downloads'] })
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['torrents'] })
    })
    await unmount()
    queries.clear()
  })

  it('shows considered count, reason, and indexer failures on 200 no-match, and handles 409 conflicts', async () => {
    jest
      .mocked(searchAlbumAutomatically)
      .mockResolvedValueOnce({
        grabbed: null,
        considered: 2,
        reason: 'No release qualifies among the 2 found; the best was rejected: below cutoff.',
        failures: [{ indexer: 'Drunken', error: 'rate limited' }],
      })
      .mockRejectedValueOnce(new ApiError('invalid', 'a download for this album is already in progress', 409))
    const { queries, unmount } = await open()

    await fireEvent.press(await screen.findByText('Search automatically'))
    await act(async () => void pressAlert('Search and download'))
    await screen.findByText('No release grabbed')
    await screen.findByText('Considered 2 releases. No release qualifies among the 2 found; the best was rejected: below cutoff.')
    await screen.findByText('Not every indexer answered, so results may be missing. Drunken: rate limited.')

    await fireEvent.press(screen.getByText('Search automatically'))
    await act(async () => void pressAlert('Search and download'))
    await screen.findByText('Cannot search right now')
    await screen.findByText('A download for this album is already in progress')
    await unmount()
    queries.clear()
  })

  it('hides search actions without library.write', async () => {
    mockCanWrite = false
    const { queries, unmount } = await open()
    await screen.findByText('Homogenic')
    expect(screen.queryByText('Search automatically')).toBeNull()
    expect(screen.queryByText('Choose a release')).toBeNull()
    await unmount()
    queries.clear()
  })
})
