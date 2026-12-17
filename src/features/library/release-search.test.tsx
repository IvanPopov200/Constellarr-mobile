import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert, type AlertButton } from 'react-native'

import type { Release } from '@/api/movies'

import { ReleaseSearch } from './release-search'

jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const pressAlert = (label: string) => {
  const calls = jest.mocked(Alert.alert).mock.calls
  const buttons = calls[calls.length - 1][2] as AlertButton[]
  return buttons.find((button) => button.text === label)?.onPress?.()
}

async function setup(releases: Release[], extra: { autoSearch?: boolean; variant?: 'primary' | 'outline' } = {}) {
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } } })
  const invalidate = jest.spyOn(queries, 'invalidateQueries')
  const search = jest.fn(async () => ({ releases, failures: [{ indexer: 'Library index', error: 'timed out' }] }))
  const grab = jest.fn(async () => ({}))
  const rendered = await render(
    <QueryClientProvider client={queries}>
      <ReleaseSearch label="Choose a release" root="movies" search={search} grab={grab} hasFiles {...extra} />
    </QueryClientProvider>,
  )
  return { queries, invalidate, search, grab, ...rendered }
}

beforeEach(() => jest.spyOn(Alert, 'alert').mockImplementation(() => undefined))
afterEach(() => jest.restoreAllMocks())

function release(id: number, allowed = true) {
  return { id: String(id), title: `Release ${id}`, size: 346351, overridable: false, decision: { allowed, details: { quality: 'HD' } } } as Release
}

it('filters beyond the first batch and starts only the confirmed release', async () => {
  const releases = Array.from({ length: 60 }, (_, i) => release(i))
  const { queries, invalidate, search, grab, unmount } = await setup(releases)
  expect(search).not.toHaveBeenCalled()
  await fireEvent.press(screen.getByText('Choose a release'))
  await screen.findByText(/Library index: timed out/)
  expect(screen.queryByText('Release 57')).toBeNull()
  await fireEvent.changeText(screen.getByLabelText('Filter releases'), '57')
  void fireEvent.press(await screen.findByText('Release 57'))
  await waitFor(() => expect(Alert.alert).toHaveBeenCalled())
  expect(grab).not.toHaveBeenCalled()
  await act(async () => { await pressAlert('Download') })
  await screen.findByText('Download queued')
  expect(grab.mock.calls).toHaveLength(1)
  expect(grab.mock.calls[0]).toContainEqual(releases[57])
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['downloads'] })
  await unmount()
  queries.clear()
})

it('never offers an override for a release the server blocks and respects cancellation', async () => {
  const { queries, grab, unmount } = await setup([release(1, false), release(2)])
  await fireEvent.press(screen.getByText('Choose a release'))
  await fireEvent.press(await screen.findByText('Release 1'))
  expect(Alert.alert).not.toHaveBeenCalled()
  void fireEvent.press(screen.getByText('Release 2'))
  await waitFor(() => expect(Alert.alert).toHaveBeenCalled())
  await act(async () => { await pressAlert('Cancel') })
  expect(grab).not.toHaveBeenCalled()
  await unmount()
  queries.clear()
})

it('starts searching immediately when opened with autoSearch and does not re-run when results close', async () => {
  const { queries, search, unmount } = await setup([release(1)], { autoSearch: true })
  await screen.findByText('Release 1')
  expect(search).toHaveBeenCalledTimes(1)
  await fireEvent.press(screen.getByText('Close results'))
  await waitFor(() => expect(screen.queryByText('Release 1')).toBeNull())
  expect(search).toHaveBeenCalledTimes(1)
  await unmount()
  queries.clear()
})
