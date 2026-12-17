import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { Alert, type AlertButton } from 'react-native'

import { album as loadAlbum, grabRelease, searchAlbum, type Album, type MusicRelease } from '@/api/music'

import { AlbumScreen } from './album-screen'

let mockCanWrite = true
let mockParams: { id: string; releases?: string } = { id: 'alb-1' }

jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/ui/poster', () => ({ Poster: () => null, artworkSource: () => null }))
jest.mock('@/ui/screen', () => ({ Screen: ({ children }: { children: ReactNode }) => children }))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))
jest.mock('@/session/session', () => ({ useApi: () => ({}), useSession: () => ({ can: (perm: string) => perm !== 'library.write' || mockCanWrite }) }))
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: jest.fn() }),
}))
jest.mock('@/api/music', () => ({
  ...jest.requireActual('@/api/music'),
  album: jest.fn(),
  searchAlbum: jest.fn(),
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
  mockParams = { id: 'alb-1' }
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  jest.mocked(loadAlbum).mockResolvedValue(sampleAlbum)
  jest.mocked(searchAlbum).mockReset()
  jest.mocked(grabRelease).mockReset()
})

afterEach(() => jest.restoreAllMocks())

describe('album releases', () => {
  it('lets the user confirm one profile override with the release ID', async () => {
    const release = { id: 'flac-7', title: 'Homogenic FLAC', size: 345678, album: 'Homogenic', decision: { format: 'flac', allowed: false, reasons: ['below cutoff'], overridable: true } } as MusicRelease
    jest.mocked(searchAlbum).mockResolvedValue({ releases: [release], failures: [] })
    jest.mocked(grabRelease).mockResolvedValue({ id: 'job' })
    const { queries, invalidate, unmount } = await open()
    await fireEvent.press(await screen.findByText('Choose a release'))
    void fireEvent.press(await screen.findByText('Homogenic FLAC'))
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled())
    expect(grabRelease).not.toHaveBeenCalled()
    await act(async () => { await pressAlert('Download anyway') })
    await waitFor(() => expect(grabRelease).toHaveBeenCalledWith({}, 'alb-1', 'flac-7', true))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['music'] })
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

  it('shows the formatted failure callout, promotes Choose another release, and auto-searches when opened with releases=1', async () => {
    mockParams = { id: 'alb-1', releases: '1' }
    const release = { id: 'flac-8', title: 'Homogenic 24bit FLAC', size: 555000, album: 'Homogenic', decision: { format: 'flac', allowed: true, reasons: null, overridable: true } } as MusicRelease
    jest.mocked(loadAlbum).mockResolvedValue({ ...sampleAlbum, status: 'failed', error: 'too many missing articles' })
    jest.mocked(searchAlbum).mockResolvedValue({ releases: [release], failures: [] })
    const { queries, unmount } = await open()
    await screen.findByText('Download failed')
    await screen.findByText('This release is missing or incomplete on the configured Usenet servers.')
    await screen.findByText('Homogenic 24bit FLAC')
    expect(searchAlbum).toHaveBeenCalledTimes(1)
    await unmount()
    queries.clear()
  })
})
