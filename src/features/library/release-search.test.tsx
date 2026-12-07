import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert, type AlertButton } from 'react-native'

import { ApiError } from '@/api/client'
import type { Job } from '@/api/downloads'
import type { AutoSearchResult } from '@/api/movies'

import { ReleaseSearch } from './release-search'

jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const pressAlert = (label: string) => {
  const calls = jest.mocked(Alert.alert).mock.calls
  const buttons = calls[calls.length - 1][2] as AlertButton[]
  return buttons.find((button) => button.text === label)?.onPress?.()
}

async function setup(run: () => Promise<AutoSearchResult>) {
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } } })
  const invalidate = jest.spyOn(queries, 'invalidateQueries')
  const search = jest.fn(async () => ({ releases: [], failures: [] }))
  const grab = jest.fn(async () => ({}))
  const rendered = await render(
    <QueryClientProvider client={queries}>
      <ReleaseSearch
        label="Choose a release"
        root="movies"
        search={search}
        grab={grab}
        automatic={{ title: 'Search automatically for Heat?', message: 'Starts downloading the best release.', primary: true, run }}
      />
    </QueryClientProvider>,
  )
  return { queries, invalidate, search, grab, ...rendered }
}

beforeEach(() => jest.spyOn(Alert, 'alert').mockImplementation(() => undefined))
afterEach(() => jest.restoreAllMocks())

describe('ReleaseSearch automatic search', () => {
  it('asks before starting a download, reports a grabbed release, and invalidates library and queue queries', async () => {
    const run = jest.fn(async (): Promise<AutoSearchResult> => ({
      grabbed: 1,
      jobs: [{ id: 'j1', title: 'Heat.1995.1080p' } as Job],
      considered: 3,
      failures: [],
    }))
    const { invalidate, queries, unmount } = await setup(run)

    await fireEvent.press(screen.getByText('Search automatically'))
    expect(Alert.alert).toHaveBeenCalledWith('Search automatically for Heat?', 'Starts downloading the best release.', expect.any(Array), expect.anything())
    await act(async () => void pressAlert('Cancel'))
    expect(run).not.toHaveBeenCalled()

    await fireEvent.press(screen.getByText('Search automatically'))
    await act(async () => void pressAlert('Search and download'))
    expect(run).toHaveBeenCalledTimes(1)
    await screen.findByText('Download started')
    await screen.findByText('Heat.1995.1080p is now queued to download.')
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['movies'] })
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['downloads'] })
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['torrents'] })
    })
    await unmount()
    queries.clear()
  })

  it('shows considered count, server reason, and indexer failures when nothing matches', async () => {
    const run = jest.fn(async (): Promise<AutoSearchResult> => ({
      grabbed: 0,
      jobs: [],
      considered: 2,
      reason: 'No release qualifies among the 2 found; the best was rejected: below cutoff.',
      failures: [{ indexer: 'NZBGeek', error: 'timed out' }],
    }))
    const { search, queries, unmount } = await setup(run)

    await fireEvent.press(screen.getByText('Search automatically'))
    await act(async () => void pressAlert('Search and download'))
    await screen.findByText('No release grabbed')
    await screen.findByText('Considered 2 releases. No release qualifies among the 2 found; the best was rejected: below cutoff.')
    await screen.findByText('Not every indexer answered, so results may be missing. NZBGeek: timed out.')

    // Starting manual search clears the previous automatic search outcome.
    await fireEvent.press(screen.getByText('Choose a release'))
    await screen.findByText('No releases found')
    expect(search).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('No release grabbed')).toBeNull()
    await unmount()
    queries.clear()
  })

  it('explains a 409 conflict and refreshes queries, and shows indexer failures on 502 errors', async () => {
    const run = jest
      .fn()
      .mockRejectedValueOnce(new ApiError('invalid', 'a metadata refresh is already in progress', 409))
      .mockRejectedValueOnce(
        new ApiError(
          'server',
          'no indexer answered',
          502,
          undefined,
          new Headers({ 'X-Indexer-Failures': encodeURIComponent(JSON.stringify([{ indexer: 'NZBGeek', error: 'timed out' }])) }),
        ),
      )
    const { invalidate, queries, unmount } = await setup(run)

    await fireEvent.press(screen.getByText('Search automatically'))
    await act(async () => void pressAlert('Search and download'))
    await screen.findByText('Cannot search right now')
    await screen.findByText('A metadata refresh is already in progress')
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['movies'] }))

    await fireEvent.press(screen.getByText('Search automatically'))
    await act(async () => void pressAlert('Search and download'))
    await screen.findByText('Not every indexer answered, so results may be missing. NZBGeek: timed out.')
    await unmount()
    queries.clear()
  })
})
