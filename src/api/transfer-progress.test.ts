import { QueryClient } from '@tanstack/react-query'

import type { Job, TorrentJob } from '@/api/downloads'
import { applyProgress, loadWithProgress, patchJobs, patchTorrents, transferKeys } from '@/api/transfer-progress'

// No garbage-collection timers, so Jest can exit.
const cache = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
const job = { id: 'u1', status: 'downloading', bytesDone: 0, bytesTotal: 2000, bytesPerSecond: 0 } as Job
const torrent = { id: 't1', status: 'downloading', bytesDone: 0, bytesTotal: 2000, downloadRate: 0, etaSeconds: 0 } as unknown as TorrentJob
const progress = (id: string, topic: 'downloads' | 'torrents' = 'downloads', percent = 50, state = 'downloading') => ({
  topic: 'progress' as const,
  transfer: { topic, id, state, percent, bytesPerSecond: 10, remainingSeconds: 100 },
})

describe('applyProgress', () => {
  it('patches the cached Usenet list without refetching', () => {
    const queries = cache()
    queries.setQueryData(transferKeys.usenet, [job])
    const invalidate = jest.spyOn(queries, 'invalidateQueries')
    applyProgress(queries, progress('u1'))
    expect(queries.getQueryData<Job[]>(transferKeys.usenet)![0]).toMatchObject({ bytesDone: 1000, bytesPerSecond: 10 })
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('reloads the list for a transfer it has not seen at most every 30 seconds, without cancelling a load in flight', () => {
    const queries = cache()
    queries.setQueryData(transferKeys.torrents, [])
    const invalidate = jest.spyOn(queries, 'invalidateQueries')
    // An active torrent older than the server's latest 100 never appears, and reports progress every second.
    for (let second = 0; second < 60; second++) applyProgress(queries, progress('t9', 'torrents'), second * 1000)
    expect(invalidate).toHaveBeenCalledTimes(2)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: transferKeys.torrents }, { cancelRefetch: false })
  })

  it('keeps that limit when Home and Downloads both apply every event', () => {
    const queries = cache()
    queries.setQueryData(transferKeys.torrents, [])
    const invalidate = jest.spyOn(queries, 'invalidateQueries')
    for (let second = 0; second < 60; second++) {
      applyProgress(queries, progress('t8', 'torrents'), second * 1000)
      applyProgress(queries, progress('t8', 'torrents'), second * 1000)
    }
    expect(invalidate).toHaveBeenCalledTimes(2)
  })

  it('leaves a list whose last load failed as it is, so rows refused with 403 do not come back', async () => {
    const queries = cache()
    queries.setQueryData(transferKeys.usenet, [job])
    await queries.fetchQuery({ queryKey: transferKeys.usenet, queryFn: () => Promise.reject(new Error('forbidden')), retry: false }).catch(() => undefined)
    const invalidate = jest.spyOn(queries, 'invalidateQueries')
    applyProgress(queries, progress('u1'))
    applyProgress(queries, progress('u9'))
    expect(queries.getQueryState(transferKeys.usenet)).toMatchObject({ status: 'error', data: [job] })
    expect(invalidate).not.toHaveBeenCalled()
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

describe('progress events', () => {
  const event = (id: string, topic: 'downloads' | 'torrents' = 'downloads') => ({ topic, id, state: 'downloading', percent: 60.4, bytesPerSecond: 80, remainingSeconds: 5 })

  it('moves one Usenet row and leaves the rest', () => {
    const jobs = [job, { ...job, id: 'u2' }]
    const next = patchJobs(jobs, event('u1'))!
    expect(next[0]).toMatchObject({ bytesDone: 1208, bytesPerSecond: 80 })
    expect(next[1]).toBe(jobs[1])
    expect(jobs[0].bytesDone).toBe(0)
  })

  it('moves a torrent with its own time left', () => {
    expect(patchTorrents([torrent], event('t1', 'torrents'))![0]).toMatchObject({ bytesDone: 1208, downloadRate: 80, etaSeconds: 5 })
  })

  it('asks for a reload when the row is unknown or has no size yet', () => {
    expect(patchJobs([job], event('missing'))).toBeUndefined()
    expect(patchJobs([{ ...job, bytesTotal: 0 }], event('u1'))).toBeUndefined()
  })
})

it('replays upload and swarm changes at 100%, including a zero rate, without rolling back a newer upload total', async () => {
  const queries = cache()
  const sharing = { ...torrent, status: 'seeding' as const, bytesDone: 2000, uploadRate: 120, uploaded: 2000, ratio: 1, peers: 8, seeds: 3 }
  const transfer = { ...progress('t1', 'torrents', 100, 'seeding').transfer, uploaded: 3200, uploadBytesPerSecond: 0, peers: 4, seeds: 0, seedingSeconds: 100 }
  const duringLoad = () => loadWithProgress('torrents', async () => {
    applyProgress(queries, { topic: 'progress', transfer })
    return [sharing]
  }, patchTorrents)
  expect((await duringLoad())[0]).toMatchObject({ uploadRate: 0, uploaded: 3200, peers: 4, seeds: 0, seedingElapsedSeconds: 100, ratio: 1.6 })
  sharing.uploaded = 3400
  expect((await duringLoad())[0].uploaded).toBe(3400)
})

it('preserves swarm figures on progress from servers that omit them', () => {
  const row = { ...torrent, uploadRate: 10, peers: 2, ratio: 1.2, uploaded: 2400 }
  expect(patchTorrents([row], progress(row.id, 'torrents').transfer)?.[0]).toMatchObject({ uploadRate: 10, peers: 2, ratio: 1.2, uploaded: 2400 })
})
