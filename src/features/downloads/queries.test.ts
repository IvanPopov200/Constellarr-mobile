import { QueryClient } from '@tanstack/react-query'

import type { Job } from '@/api/downloads'
import { confirmation } from '@/features/downloads/actions'
import { applyProgress, keys } from '@/features/downloads/queries'
import { fromJob, fromTorrent } from '@/features/downloads/transfers'

// The status primitive animates live work; these tests only read its words.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }))

// No garbage-collection timers, so Jest can exit.
const cache = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
const job = { id: 'u1', bytesDone: 0, bytesTotal: 2000, bytesPerSecond: 0 } as Job
const progress = (id: string, topic: 'downloads' | 'torrents' = 'downloads') => ({ topic: 'progress' as const, transfer: { topic, id, state: 'downloading', percent: 50, bytesPerSecond: 10, remainingSeconds: 100 } })

describe('applyProgress', () => {
  it('patches the cached Usenet list without refetching', () => {
    const queries = cache()
    queries.setQueryData(keys.usenet, [job])
    const invalidate = jest.spyOn(queries, 'invalidateQueries')
    applyProgress(queries, progress('u1'))
    expect(queries.getQueryData<Job[]>(keys.usenet)![0]).toMatchObject({ bytesDone: 1000, bytesPerSecond: 10 })
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('reloads the list once for a transfer it has not seen, without cancelling a load in flight', () => {
    const queries = cache()
    queries.setQueryData(keys.torrents, [])
    const invalidate = jest.spyOn(queries, 'invalidateQueries')
    applyProgress(queries, progress('t9', 'torrents'))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.torrents }, { cancelRefetch: false })
  })

  it('ignores progress for a list nobody loaded and other events', () => {
    const queries = cache()
    const invalidate = jest.spyOn(queries, 'invalidateQueries')
    applyProgress(queries, progress('u1'))
    applyProgress(queries, { topic: 'downloads', id: 'u1' })
    expect(invalidate).not.toHaveBeenCalled()
  })
})

describe('confirmation', () => {
  const usenet = fromJob({ ...job, protocol: 'usenet', title: 'Heat', status: 'downloading', createdAt: '', updatedAt: '', files: [], releaseId: '', segmentsDone: 0, segmentsTotal: 0, missingSegments: 0 }, false)

  it('asks before cancelling or retrying and says partial data is kept', () => {
    expect(confirmation(usenet, 'cancel')?.message).toBe('Heat stops. What has downloaded so far is kept, so Retry picks up where it stopped.')
    expect(confirmation(usenet, 'retry')).toMatchObject({ confirmLabel: 'Retry', destructive: false })
  })

  it('runs pause, resume, and dismiss at once', () => {
    expect(confirmation(usenet, 'pause')).toBeNull()
    expect(confirmation(usenet, 'resume')).toBeNull()
    expect(confirmation(usenet, 'dismiss')).toBeNull()
  })

  it('says whether removing a torrent deletes its files and how much', () => {
    const seeding = fromTorrent({ id: 't1', name: 'Show', infoHash: 'x', status: 'seeding', bytesDone: 2048, bytesTotal: 2048, files: [], addedAt: '', updatedAt: '' } as never, false)
    expect(confirmation(seeding, 'remove')?.message).toBe('Show leaves the list and stops seeding. Its downloaded files stay on disk.')
    expect(confirmation(seeding, 'delete')?.message).toBe('Show leaves the list and stops seeding, and its downloaded files (2.0 KB) are deleted from disk. Copies already imported into the library stay.')
  })
})
