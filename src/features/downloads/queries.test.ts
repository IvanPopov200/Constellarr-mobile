import { QueryClient } from '@tanstack/react-query'

import type { Job, TorrentJob } from '@/api/downloads'
import { staleAfter } from '@/api/query-keys'
import { confirmation, queuePauseConfirmation } from '@/features/downloads/actions'
import { applyProgress, keys, loadWithProgress, refetchEnabled } from '@/features/downloads/queries'
import { fromJob, fromTorrent, patchJobs, torrentActions } from '@/features/downloads/transfers'

// The status primitive animates live work; these tests only read its words.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }))

// No garbage-collection timers, so Jest can exit.
const cache = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
const job = { id: 'u1', status: 'downloading', bytesDone: 0, bytesTotal: 2000, bytesPerSecond: 0 } as Job
const progress = (id: string, topic: 'downloads' | 'torrents' = 'downloads', percent = 50, state = 'downloading') => ({
  topic: 'progress' as const,
  transfer: { topic, id, state, percent, bytesPerSecond: 10, remainingSeconds: 100 },
})

describe('applyProgress', () => {
  it('patches the cached Usenet list without refetching', () => {
    const queries = cache()
    queries.setQueryData(keys.usenet, [job])
    const invalidate = jest.spyOn(queries, 'invalidateQueries')
    applyProgress(queries, progress('u1'))
    expect(queries.getQueryData<Job[]>(keys.usenet)![0]).toMatchObject({ bytesDone: 1000, bytesPerSecond: 10 })
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('reloads the list for a transfer it has not seen at most every 30 seconds, without cancelling a load in flight', () => {
    const queries = cache()
    queries.setQueryData(keys.torrents, [])
    const invalidate = jest.spyOn(queries, 'invalidateQueries')
    // An active torrent older than the server's latest 100 never appears, and reports progress every second.
    for (let second = 0; second < 60; second++) applyProgress(queries, progress('t9', 'torrents'), second * 1000)
    expect(invalidate).toHaveBeenCalledTimes(2)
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

describe('loadWithProgress', () => {
  it('replays progress heard during a load onto an older response', async () => {
    let answer: (rows: Job[]) => void = () => undefined
    const queries = cache()
    const load = loadWithProgress('downloads', () => new Promise<Job[]>((resolve) => (answer = resolve)), patchJobs)
    applyProgress(queries, progress('u1', 'downloads', 70))
    answer([{ ...job, bytesDone: 600 }])
    expect((await load)[0].bytesDone).toBe(1400)
  })

  it('keeps the response when the transfer changed state or is already further along', async () => {
    let answer: (rows: Job[]) => void = () => undefined
    const queries = cache()
    const load = loadWithProgress('downloads', () => new Promise<Job[]>((resolve) => (answer = resolve)), patchJobs)
    applyProgress(queries, progress('u1', 'downloads', 70))
    applyProgress(queries, progress('u2', 'downloads', 40))
    answer([
      { ...job, status: 'verifying', bytesDone: 2000 },
      { ...job, id: 'u2', bytesDone: 1200 },
    ])
    expect((await load).map((row) => row.bytesDone)).toEqual([2000, 1200])
  })
})

describe('refetchEnabled', () => {
  it('skips a query the account may not read, such as storage without settings.read', async () => {
    const allowed = { isEnabled: true, refetch: jest.fn() }
    const storage = { isEnabled: false, refetch: jest.fn() }
    await refetchEnabled(allowed as never, storage as never)
    expect(allowed.refetch).toHaveBeenCalled()
    expect(storage.refetch).not.toHaveBeenCalled()
  })
})

describe('staleAfter', () => {
  it('refreshes transfers when the library changes, so a finished import leaves Importing', () => {
    for (const topic of ['movies', 'tv', 'music'] as const) expect(staleAfter[topic]).toEqual(expect.arrayContaining(['downloads', 'torrents']))
  })
})

describe('confirmation', () => {
  const usenet = fromJob({ ...job, protocol: 'usenet', title: 'Heat', status: 'downloading', createdAt: '', updatedAt: '', files: [], releaseId: '', segmentsDone: 0, segmentsTotal: 0, missingSegments: 0 }, false)

  it('says a cancelled or dismissed Usenet download may start over after a day', () => {
    const later = 'What has downloaded so far is kept for at least a day; a Retry within that time picks up where it stopped, and one after it starts over.'
    expect(confirmation(usenet, 'cancel')?.message).toBe(`Heat stops. ${later}`)
    expect(confirmation(usenet, 'dismiss')).toMatchObject({ message: `Heat moves to Finished. ${later}`, confirmLabel: 'Dismiss' })
    expect(confirmation(usenet, 'retry')?.message).toContain('starts over otherwise')
  })

  it('runs pause and resume at once, and asks before resuming the whole queue', () => {
    expect(confirmation(usenet, 'pause')).toBeNull()
    expect(confirmation(usenet, 'resume')).toBeNull()
    expect(queuePauseConfirmation(true)).toBeNull()
    expect(queuePauseConfirmation(false)).toMatchObject({ confirmLabel: 'Resume all' })
  })

  it('retries only the import of a seeding torrent whose extraction failed', () => {
    const torrent = { id: 't1', name: 'Show', infoHash: 'x', bytesDone: 2048, bytesTotal: 2048, files: [], addedAt: '', updatedAt: '' } as unknown as TorrentJob
    const seeding = { ...torrent, status: 'seeding', processing: { state: 'failed' } } as TorrentJob
    expect(torrentActions(seeding)).toContain('reimport')
    expect(torrentActions(seeding)).not.toContain('retry')
    expect(confirmation(fromTorrent(seeding, false), 'reimport')?.message).toBe('Show keeps seeding while its downloaded files are prepared for the library again. Nothing downloads again.')
    expect(torrentActions({ ...seeding, status: 'completed' })).toContain('retry')
  })

  it('says whether removing a torrent deletes its files and how much', () => {
    const seeding = fromTorrent({ id: 't1', name: 'Show', infoHash: 'x', status: 'seeding', bytesDone: 2048, bytesTotal: 2048, files: [], addedAt: '', updatedAt: '' } as never, false)
    expect(confirmation(seeding, 'remove')?.message).toBe('Show leaves the list and stops seeding. Its downloaded files stay on disk.')
    expect(confirmation(seeding, 'delete')?.message).toBe('Show leaves the list and stops seeding, and its downloaded files (2.0 KB) are deleted from disk. Copies already imported into the library stay.')
  })
})
