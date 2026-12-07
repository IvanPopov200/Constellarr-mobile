import type { Job, TorrentJob } from '@/api/downloads'
import { staleAfter } from '@/api/query-keys'
import { confirmation, queuePauseConfirmation } from '@/features/downloads/actions'
import { refetchEnabled } from '@/features/downloads/queries'
import { fromJob, fromTorrent, torrentActions } from '@/features/downloads/transfers'

// The status primitive animates live work; these tests only read its words.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }))

const job = { id: 'u1', status: 'downloading', bytesDone: 0, bytesTotal: 2000, bytesPerSecond: 0 } as Job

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
