import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert, type AlertButton } from 'react-native'

import { createClient } from '@/api/client'

import { ManageScreen } from './manage-screen'

jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/ui/poster', () => ({ Poster: () => null }))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))

const mib = 1024 * 1024
const file = (path: string, size = 700 * mib) => ({ rootId: 'films', path, size, quality: 'WEB-1080p', score: 1, importedAt: '2026-12-01T00:00:00Z' })
const metadata = { title: 'Sintel', imdbId: 'tt1727587', poster: '' }
const episode = (number: number, path: string) => ({ id: `e${number}`, seriesId: 's1', season: 1, number, title: `Part ${number}`, monitored: true, status: 'available', files: [file(path)] })

let mockPermissions: string[]
let version: string
let answers: Record<string, unknown>
let writes: string[]
let mockParams: Record<string, string>
const mockFetch = jest.fn(async (url: string, init: RequestInit) => {
  const path = url.replace('http://nas:8080/api/v1', '')
  if (init.method !== 'GET') writes.push(`${init.method} ${path}`)
  const answer = path === '/operations/about' ? { version } : (answers[`${init.method} ${path}`] ?? answers[path])
  return answer === undefined ? new Response('{"error":"not found"}', { status: 404 }) : new Response(JSON.stringify(answer), { status: 200 })
})
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)
jest.mock('@/session/session', () => ({ useApi: () => mockClient, useSession: () => ({ can: (permission: string) => mockPermissions.includes(permission) }) }))

const mockRouter = { back: jest.fn(), dismiss: jest.fn(), push: jest.fn() }
let mockPages: { name: string; params?: object }[]
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ getState: () => ({ routes: [{ name: '(tabs)', state: { index: 0, routes: [{ name: '(library)', state: { routes: mockPages } }] } }, { name: 'manage' }] }) }),
}))

type Queued = { id: string; albumId: string; artistId: string }
const mockMusic = { queue: [] as Queued[], current: null as Queued | null, remove: jest.fn(async () => {}), clear: jest.fn(async () => {}) }
jest.mock('@/player', () => ({ playerHref: jest.fn(), useMusic: () => mockMusic }))

const alerts = () => jest.mocked(Alert.alert).mock.calls
const press = (label: string) => act(async () => (alerts().at(-1)![2] as AlertButton[]).find((button) => button.text === label)!.onPress!())

let queries: QueryClient
const open = async (params: Record<string, string>) => {
  mockParams = params
  queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } })
  await render(
    <QueryClientProvider client={queries}>
      <ManageScreen />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  mockPermissions = ['library.read', 'library.write', 'monitoring.read', 'subtitles.read', 'subtitles.write']
  version = 'v0.1.0-alpha.20'
  writes = []
  mockPages = [{ name: 'library/index' }, { name: 'movies/[id]', params: { id: 'm1' } }]
  Object.assign(mockMusic, { queue: [], current: null })
  const movie = { id: 'm1', metadata, monitored: true, status: 'available', files: [file('Sintel (2010)/Sintel.mkv')] }
  const album = { id: 'a1', artistId: 'r1', artistName: 'Chris Zabriskie', title: 'Reappear', size: 90 * mib, format: 'mp3', status: 'available', type: 'Album', tracks: [], files: [] }
  answers = {
    '/movies/m1': movie,
    '/movies/m1/history': [],
    'DELETE /movies/m1/file?rootId=films&path=Sintel%20(2010)%2FSintel.mkv': { ...movie, monitored: false, status: 'unmonitored', files: [] },
    'DELETE /movies/m1?deleteFiles=false': { ok: true },
    'DELETE /movies/m1?deleteFiles=true': { ok: true },
    '/tv/s1': { id: 's1', metadata: { ...metadata, title: 'Pioneer One' }, status: 'available', downloaded: 2, total: 2, episodes: [episode(1, 'S01E01E02.mkv'), episode(2, 'S01E01E02.mkv')] },
    '/tv/s1/history': [],
    '/music/albums/a1': album,
    '/music/artists/r1': { id: 'r1', name: 'Chris Zabriskie', status: 'available', albums: [album] },
    'DELETE /music/albums/a1?deleteFiles=true': { ok: true },
    '/subtitles/movie/m1': { video: { rootId: 'films', path: 'Sintel (2010)/Sintel.mkv' }, sidecars: [{ path: 'Sintel (2010)/Sintel.en.srt', language: 'en', format: 'srt', source: 'scan', forced: false, hi: false, size: 1 }] },
    '/subtitles/movie/m1/streams': [],
    '/subtitles/jobs?limit=50': [],
    'DELETE /subtitles/movie/m1/file?path=Sintel%20(2010)%2FSintel.en.srt': { ok: true },
  }
})
afterEach(() => {
  queries.clear()
  jest.restoreAllMocks()
  jest.clearAllMocks()
})

it('deletes one file only after a warning that names it, and shows the movie the server answers with', async () => {
  await open({ kind: 'movie', id: 'm1' })
  await fireEvent.press(await screen.findByText('File'))
  await fireEvent.press(await screen.findByLabelText('Delete Sintel.mkv'))
  const [title, message] = alerts()[0]
  expect(title).toBe('Permanently delete this file?')
  for (const part of ['Sintel.mkv (700 MB)', 'cannot be undone', 'Sintel stays in your library but is no longer monitored', 'still seeding keeps its own copy']) expect(message).toContain(part)
  await press('Cancel')
  expect(writes).toEqual([])

  await fireEvent.press(screen.getByLabelText('Delete Sintel.mkv'))
  // Whatever refetches next answers as the server now would.
  answers['/movies/m1'] = answers['DELETE /movies/m1/file?rootId=films&path=Sintel%20(2010)%2FSintel.mkv']
  await press('Delete file')
  expect(writes).toEqual(['DELETE /movies/m1/file?rootId=films&path=Sintel%20(2010)%2FSintel.mkv'])
  await waitFor(() => expect(screen.queryByText('File')).toBeNull())
  expect(mockRouter.back).not.toHaveBeenCalled()
})

it('says which episodes a shared file holds', async () => {
  await open({ kind: 'episode', id: 's1', episodeId: 'e1' })
  await fireEvent.press(await screen.findByText('File'))
  await fireEvent.press(await screen.findByLabelText('Delete S01E01E02.mkv'))
  expect(alerts()[0][1]).toContain('It holds S01E01, S01E02. Each of them stays listed but is no longer monitored')
})

it('leaves the files alone unless the person chooses otherwise, then closes the pages of what it removed', async () => {
  await open({ kind: 'movie', id: 'm1' })
  await fireEvent.press(await screen.findByText('Remove from library'))
  await fireEvent.press(screen.getByText('Remove…'))
  expect(alerts()[0][0]).toBe('Remove Sintel?')
  expect(alerts()[0][1]).toContain('Files on disk are left alone.')
  await press('Cancel')

  await fireEvent(await screen.findByLabelText('Also delete the files from disk'), 'valueChange', true)
  await fireEvent.press(screen.getByText('Remove and delete…'))
  expect(alerts()[1][0]).toBe('Remove Sintel and delete the files?')
  for (const part of ['The files (700 MB) are permanently deleted', 'cannot be undone', 'still seeding keeps its own copy']) expect(alerts()[1][1]).toContain(part)
  await press('Remove and delete')
  expect(writes).toEqual(['DELETE /movies/m1?deleteFiles=true'])
  expect(mockRouter.back).toHaveBeenCalledTimes(1)
  expect(mockRouter.dismiss).toHaveBeenCalledWith(1)
})

it('keeps the sheet and the page open when the server refuses', async () => {
  delete answers['DELETE /movies/m1?deleteFiles=false']
  await open({ kind: 'movie', id: 'm1' })
  await fireEvent.press(await screen.findByText('Remove from library'))
  await fireEvent.press(screen.getByText('Remove…'))
  await press('Remove')
  expect(alerts()[1][0]).toBe('Remove failed')
  await press('Cancel')
  expect(mockRouter.back).not.toHaveBeenCalled()
})

it.each([
  ['a server that only recycles', 'v0.1.0-alpha.19', true],
  ['an account that may not ask for the version', 'v0.1.0-alpha.20', false],
])('offers %s only what is true everywhere', async (_, running, monitoring) => {
  version = running
  if (!monitoring) mockPermissions = mockPermissions.filter((permission) => permission !== 'monitoring.read')
  await open({ kind: 'movie', id: 'm1' })
  await fireEvent.press(await screen.findByText('File'))
  await screen.findByText('Sintel.mkv')
  await waitFor(() => expect(queries.isFetching()).toBe(0))
  expect(screen.queryByLabelText('Delete Sintel.mkv')).toBeNull()
  await fireEvent.press(screen.getByText('Subtitles'))
  await screen.findByText('EN')
  expect(screen.queryByLabelText('Delete EN')).toBeNull()
  await fireEvent.press(screen.getByText('Remove from library'))
  expect(screen.queryByLabelText('Also delete the files from disk')).toBeNull()
  await fireEvent.press(screen.getByText('Remove…'))
  await press('Remove')
  expect(writes).toEqual(['DELETE /movies/m1?deleteFiles=false'])
})

it('hides every control from an account that may only read', async () => {
  mockPermissions = ['library.read', 'monitoring.read', 'subtitles.read']
  await open({ kind: 'movie', id: 'm1' })
  await fireEvent.press(await screen.findByText('File'))
  await screen.findByText('Sintel.mkv')
  await waitFor(() => expect(queries.isFetching()).toBe(0))
  expect(screen.queryByLabelText('Delete Sintel.mkv')).toBeNull()
  expect(screen.queryByText('Remove from library')).toBeNull()
  await fireEvent.press(screen.getByText('Subtitles'))
  await screen.findByText('EN')
  expect(screen.queryByLabelText('Delete EN')).toBeNull()
})

it('deletes one subtitle file with subtitles.write alone', async () => {
  mockPermissions = ['library.read', 'monitoring.read', 'subtitles.read', 'subtitles.write']
  await open({ kind: 'movie', id: 'm1' })
  await fireEvent.press(await screen.findByText('Subtitles'))
  await fireEvent.press(await screen.findByLabelText('Delete EN'))
  expect(alerts()[0][1]).toBe('Sintel.en.srt is erased from disk. This cannot be undone.')
  await press('Delete')
  expect(writes).toEqual(['DELETE /subtitles/movie/m1/file?path=Sintel%20(2010)%2FSintel.en.srt'])
})

it('takes the songs of a deleted album out of the queue, the playing one last', async () => {
  const song = (id: string, albumId: string) => ({ id, albumId, artistId: 'r1' })
  mockMusic.queue = [song('1', 'a1'), song('2', 'a1'), song('3', 'a2')]
  mockMusic.current = mockMusic.queue[0]
  mockPages = [{ name: 'music/index' }, { name: 'music/artists/[id]', params: { id: 'r1' } }, { name: 'music/albums/[id]', params: { id: 'a1' } }]
  await open({ kind: 'album', id: 'a1' })
  await fireEvent.press(await screen.findByText('Remove from library'))
  await fireEvent(await screen.findByLabelText('Also delete the files from disk'), 'valueChange', true)
  await fireEvent.press(screen.getByText('Remove and delete…'))
  expect(alerts()[0][1]).toContain('The songs leave the queue.')
  await press('Remove and delete')
  expect(mockRouter.dismiss).toHaveBeenCalledWith(1)
  expect(mockMusic.remove.mock.calls).toEqual([['2'], ['1']])
  expect(mockMusic.clear).not.toHaveBeenCalled()
})

it('removes an artist from its own sheet', async () => {
  await open({ kind: 'artist', id: 'r1' })
  await fireEvent.press(await screen.findByText('Remove from library'))
  await fireEvent.press(screen.getByText('Remove…'))
  expect(alerts()[0].slice(0, 2)).toEqual(['Remove Chris Zabriskie?', 'The artist and 1 album leave your library, are no longer searched, and their unfinished downloads are cancelled. Files on disk are left alone.'])
})
