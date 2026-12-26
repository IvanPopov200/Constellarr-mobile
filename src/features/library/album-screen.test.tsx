import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { Alert, type AlertButton } from 'react-native'

import { albumPlayback, album as loadAlbum, grabRelease, searchAlbum, type Album, type MusicRelease } from '@/api/music'

import { AlbumScreen } from './album-screen'
import { ManageScreen } from './manage-screen'

let mockCanWrite = true
let mockParams: Record<string, string> = {}
const mockPush = jest.fn()

jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/ui/poster', () => ({ Poster: () => null, artworkSource: () => null }))
jest.mock('@/ui/screen', () => ({ Screen: ({ children }: { children: ReactNode }) => children, useBleed: () => undefined }))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))
jest.mock('@/session/session', () => ({ useApi: () => ({}), useSession: () => ({ can: (perm: string) => perm !== 'library.write' || mockCanWrite }) }))
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}))
// What a play started with, after looking its songs up the way the queue does.
const mockPlayed = jest.fn()
const mockMusic = {
  current: null as { albumId: string; itemId: string } | null,
  play: jest.fn(async (songs: unknown[] | ((signal: AbortSignal) => Promise<unknown[]>), options?: { signal?: AbortSignal }) =>
    mockPlayed(typeof songs === 'function' ? await songs(options?.signal ?? new AbortController().signal) : songs, options),
  ),
  playNext: jest.fn(),
  addToQueue: jest.fn(),
}
jest.mock('@/player', () => ({ playerHref: jest.fn(), useMusic: () => mockMusic, useFavourite: () => undefined, useFavouriteMarks: () => undefined, useToggleFavourite: () => jest.fn(), useAccount: () => () => null }))
jest.mock('@/ui/playback-support', () => ({ usePlaybackSupported: () => 'supported' }))
jest.mock('@/ui/ambient', () => ({ Ambient: () => null }))
jest.mock('@/api/music', () => ({
  ...jest.requireActual('@/api/music'),
  album: jest.fn(),
  albumPlayback: jest.fn(),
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

async function open(page = <AlbumScreen />) {
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity } } })
  const invalidate = jest.spyOn(queries, 'invalidateQueries')
  const rendered = await render(
    <QueryClientProvider client={queries}>
      {page}
    </QueryClientProvider>,
  )
  return { queries, invalidate, ...rendered }
}

beforeEach(() => {
  mockCanWrite = true
  mockParams = { id: 'alb-1' }
  mockPush.mockClear()
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  jest.mocked(loadAlbum).mockResolvedValue(sampleAlbum)
  jest.mocked(searchAlbum).mockReset()
  jest.mocked(grabRelease).mockReset()
  jest.mocked(albumPlayback).mockResolvedValue({ albumId: 'alb-1', itemId: 'j', tracks: [] })
  mockMusic.play.mockClear()
  mockPlayed.mockClear()
})

afterEach(() => jest.restoreAllMocks())

describe('album releases', () => {
  it('lets the user confirm one profile override with the release ID', async () => {
    const release = { id: 'flac-7', title: 'Homogenic FLAC', size: 345678, album: 'Homogenic', decision: { format: 'flac', allowed: false, reasons: ['below cutoff'], overridable: true } } as MusicRelease
    jest.mocked(searchAlbum).mockResolvedValue({ releases: [release], failures: [] })
    jest.mocked(grabRelease).mockResolvedValue({ id: 'job' })
    mockParams = { kind: 'album', id: 'alb-1' }
    const { queries, invalidate, unmount } = await open(<ManageScreen />)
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

  it('offers a release of a missing album to whoever may choose one, and a request to everyone else', async () => {
    const chooser = await open()
    await fireEvent.press(await screen.findByText('Choose a release'))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/manage', params: { kind: 'album', id: 'alb-1', releases: '1' } })
    await chooser.unmount()
    chooser.queries.clear()
    mockCanWrite = false
    const { queries, unmount } = await open()
    await screen.findByText('Request album')
    expect(screen.queryByText('Choose a release')).toBeNull()
    await unmount()
    queries.clear()
  })

  it('says why a download failed and leads to another release, which the sheet looks for as it opens', async () => {
    const release = { id: 'flac-8', title: 'Homogenic 24bit FLAC', size: 555000, album: 'Homogenic', decision: { format: 'flac', allowed: true, reasons: null, overridable: true } } as MusicRelease
    jest.mocked(loadAlbum).mockResolvedValue({ ...sampleAlbum, status: 'failed', error: 'too many missing articles' })
    jest.mocked(searchAlbum).mockResolvedValue({ releases: [release], failures: [] })
    const page = await open()
    await screen.findByText('Download failed')
    await screen.findByText('This release is missing or incomplete on the configured Usenet servers.')
    await fireEvent.press(screen.getByText('Choose another release'))
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/manage', params: { kind: 'album', id: 'alb-1', releases: '1' } })
    expect(searchAlbum).not.toHaveBeenCalled()
    await page.unmount()
    page.queries.clear()
    mockParams = { kind: 'album', id: 'alb-1', releases: '1' }
    const { queries, unmount } = await open(<ManageScreen />)
    await screen.findByText('Homogenic 24bit FLAC')
    expect(searchAlbum).toHaveBeenCalledTimes(1)
    await unmount()
    queries.clear()
  })
})

describe('album playback', () => {
  const file = (path: string) => ({ rootId: 'r', path, size: 1, format: 'flac', bitrateKbps: 0, lossless: true, score: 1, importedAt: '' })
  const track = (id: string, number: number, path?: string) => ({ id, musicBrainzId: '', disc: 1, number, title: `Song ${id}`, artist: '', durationMs: 60_000, file: path ? file(path) : undefined, missing: !path })
  const owned = { ...sampleAlbum, status: 'available', size: 3, tracks: [track('t1', 1, '/1.flac'), track('t2', 2, '/2.flac'), track('t3', 3), track('t4', 4, '/4.flac')] }

  it('plays the album from a tapped track, leaves tracks without a file or Jellyfin item alone, and says what is left out', async () => {
    jest.mocked(loadAlbum).mockResolvedValue(owned)
    jest.mocked(albumPlayback).mockResolvedValue({ albumId: 'alb-1', itemId: 'j', tracks: [{ trackId: 't1', path: '/1.flac', disc: 1, number: 1, itemId: 'j1' }, { trackId: 't2', path: '/2.flac', disc: 1, number: 2, itemId: 'j2' }] })
    const { queries, unmount } = await open()
    await screen.findByText('Jellyfin is still adding one of these songs, so Play leaves it out for now.')
    await fireEvent.press(screen.getByText('Song t3'))
    await fireEvent.press(screen.getByText('Song t4'))
    expect(mockPlayed).not.toHaveBeenCalled()
    await fireEvent.press(screen.getByText('Song t2'))
    await waitFor(() => expect(mockPlayed).toHaveBeenCalledWith([expect.objectContaining({ key: 't1' }), expect.objectContaining({ key: 't2', itemId: 'j2' })], expect.objectContaining({ index: 1 })))
    expect(screen.getAllByLabelText(/^More for/)).toHaveLength(2)
    // Play hands the queue its lookup and a signal that aborts when the page goes, so a slow lookup cannot start later.
    await fireEvent.press(screen.getByLabelText('Play Homogenic'))
    const [lookup, options] = mockMusic.play.mock.calls.at(-1) as unknown as [(signal: AbortSignal) => Promise<unknown[]>, { signal: AbortSignal }]
    expect(typeof lookup).toBe('function')
    expect(options.signal.aborted).toBe(false)
    await unmount()
    expect(options.signal.aborted).toBe(true)
    // A lookup that answers after its press ended leaves the page's cache alone.
    const kept = queries.getQueryData(['music', 'album', 'alb-1', 'playback'])
    jest.mocked(albumPlayback).mockResolvedValue({ albumId: 'alb-1', itemId: 'j', tracks: [] })
    await lookup(options.signal).catch(() => undefined)
    expect(queries.getQueryData(['music', 'album', 'alb-1', 'playback'])).toBe(kept)
    queries.clear()
  })

  it('tells screen readers which song is playing', async () => {
    jest.mocked(loadAlbum).mockResolvedValue(owned)
    jest.mocked(albumPlayback).mockResolvedValue({ albumId: 'alb-1', itemId: 'j', tracks: [{ trackId: 't1', path: '/1.flac', disc: 1, number: 1, itemId: 'j1' }, { trackId: 't2', path: '/2.flac', disc: 1, number: 2, itemId: 'j2' }] })
    mockMusic.current = { albumId: 'alb-1', itemId: 'j2' }
    const { queries, unmount } = await open()
    const row = await screen.findByRole('button', { value: { text: 'Playing' } })
    expect(row).toHaveTextContent(/Song t2/)
    mockMusic.current = null
    await unmount()
    queries.clear()
  })

  it('says Jellyfin is still adding the album when it has none of it, and asks again on the next press', async () => {
    jest.mocked(loadAlbum).mockResolvedValue(owned)
    const { queries, unmount } = await open()
    await screen.findByText('Jellyfin is still adding this album. Press Play again in a minute.')
    await fireEvent.press(screen.getByLabelText('Play Homogenic'))
    await screen.findByText('The music did not start')
    expect(mockPlayed).not.toHaveBeenCalled()
    // Jellyfin finished adding it; the next press asks again instead of reusing the empty answer.
    jest.mocked(albumPlayback).mockResolvedValue({ albumId: 'alb-1', itemId: 'j', tracks: [{ trackId: 't1', path: '/1.flac', disc: 1, number: 1, itemId: 'j1' }] })
    await fireEvent.press(screen.getByText('Try again'))
    await waitFor(() => expect(mockPlayed).toHaveBeenCalledWith([expect.objectContaining({ key: 't1' })], expect.objectContaining({ shuffle: false })))
    await unmount()
    queries.clear()
  })
})
