import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { Alert } from 'react-native'

import { downloadSubtitle, searchSubtitles, type SubtitleJob } from '@/api/subtitles'

import { SubtitlesSection } from './subtitles-section'

let mockJob: SubtitleJob | undefined
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/session/session', () => ({ useApi: () => ({}), useSession: () => ({ can: () => true }) }))
jest.mock('./title-parts', () => ({ Section: ({ children }: { children: ReactNode }) => children }))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))
jest.mock('./queries', () => ({
  ...jest.requireActual('./queries'),
  useSubtitles: () => ({ status: 'success', isPending: false, isSuccess: true, data: { video: { rootId: 'r', path: 'Heat.mkv' }, sidecars: [], wanted: [], profileId: '', monitored: true } }),
}))
jest.mock('@/api/subtitles', () => ({ ...jest.requireActual('@/api/subtitles'), searchSubtitles: jest.fn(), downloadSubtitle: jest.fn(), subtitleJob: jest.fn(async () => mockJob) }))

const result = (fileId: string, format: string) => ({ providerId: 'os', providerName: 'OpenSubtitles', fileId, language: 'en', format, forced: false, hi: false, downloads: 1, release: `Heat.${format}`, fileName: '', score: 0 })

it('starts one subtitle download at a time, from the confirmed choice until its job has finished, even across a reopened title', async () => {
  jest.mocked(searchSubtitles).mockResolvedValue({ results: [result('1', 'srt'), result('2', 'ass')], warnings: [] })
  let answer!: (job: SubtitleJob) => void
  jest.mocked(downloadSubtitle).mockImplementation(() => new Promise((resolve) => (answer = resolve)) as never)
  const alert = jest.spyOn(Alert, 'alert')
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } } })
  const open = () =>
    render(
      <QueryClientProvider client={queries}>
        <SubtitlesSection kind="movie" id="m1" />
      </QueryClientProvider>,
    )
  const first = await open()
  await fireEvent.press(screen.getByText('Search for subtitles'))
  await fireEvent.press(await screen.findByText('Heat.srt · 1 downloads'))
  const download = alert.mock.calls[0][2]?.find((button) => button.text === 'Download')
  await act(async () => void download?.onPress?.())
  expect(downloadSubtitle).toHaveBeenCalledTimes(1)

  // The first request has not answered; a second choice does nothing.
  await fireEvent.press(screen.getByText('Heat.ass · 1 downloads'))
  expect(alert).toHaveBeenCalledTimes(1)

  // Leaving the title and opening it again keeps the lock, before and after the job is queued.
  await first.unmount()
  const second = await open()
  await fireEvent.press(screen.getByText('Search for subtitles'))
  expect(searchSubtitles).toHaveBeenCalledTimes(1)
  mockJob = { id: 'j1', status: 'running', error: '' }
  await act(async () => answer({ id: 'j1', status: 'queued', error: '' }))
  await second.unmount()
  const third = await open()
  await screen.findByText('Downloading the subtitles…')
  await fireEvent.press(screen.getByText('Search for subtitles'))
  expect(searchSubtitles).toHaveBeenCalledTimes(1)

  mockJob = { id: 'j1', status: 'done', error: '' }
  await act(() => queries.invalidateQueries({ queryKey: ['subtitles', 'job', 'j1'] }))
  await waitFor(() => expect(screen.queryByText('Downloading the subtitles…')).toBeNull())
  await fireEvent.press(screen.getByText('Search for subtitles'))
  expect(searchSubtitles).toHaveBeenCalledTimes(2)
  await third.unmount()
  queries.clear()
})
