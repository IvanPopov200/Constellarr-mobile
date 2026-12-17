import type { TransferPolicy } from '@/api/downloads'
import { actionConfirmation, queuePauseConfirmation, queuePauseLabel } from '@/features/downloads/actions'
import { unlimited } from '@/features/downloads/policy'
import { pickSeedTimeUnit, seedLimitChanges, seedOriginText } from '@/features/downloads/transfer-screen'
import { fromJob, fromTorrent } from '@/features/downloads/transfers'

jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const policy = (paused: boolean, effectivePaused: boolean): TransferPolicy => ({
  config: {
    paused,
    timezone: 'UTC',
    connectionMbps: 0,
    limit: unlimited,
    scheduleEnabled: false,
    outsideSchedule: 'normal',
    windows: [],
  },
  effective: {
    paused: effectivePaused,
    reason: paused ? 'paused manually' : effectivePaused ? 'window "Quiet" is paused' : 'schedule off allows unlimited',
    limitBytesPerSecond: 0,
  },
})

describe('queue pause labels and confirmation', () => {
  it('distinguishes Pause all, Keep paused during a schedule pause, and Resume all', () => {
    expect(queuePauseLabel(policy(false, false))).toBe('Pause all')
    expect(queuePauseLabel(policy(false, true))).toBe('Keep paused')
    expect(queuePauseLabel(policy(true, true))).toBe('Resume all')
  })

  it('asks before resuming queued work and runs pausing immediately', () => {
    expect(queuePauseConfirmation(true)).toBeNull()
    expect(queuePauseConfirmation(false)).toMatchObject({ title: 'Resume all transfers?', confirmLabel: 'Resume all', destructive: false })
  })
})

describe('actionConfirmation', () => {
  const usenet = fromJob(
    {
      id: 'u1',
      protocol: 'usenet',
      releaseId: 'r1',
      title: 'Heat.1995',
      status: 'downloading',
      bytesDone: 500,
      bytesTotal: 1024 * 1024 * 1024,
      segmentsDone: 0,
      segmentsTotal: 0,
      missingSegments: 0,
      bytesPerSecond: 100,
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:05:00Z',
      files: [],
      link: { mediaType: 'movie', libraryId: 'm1', title: 'Heat', import: 'pending' },
    },
    false,
  )

  const privateTorrent = fromTorrent(
    {
      id: 't1',
      infoHash: 'abc',
      name: 'Heat.1995.mkv',
      source: 'torznab',
      status: 'seeding',
      private: true,
      bytesDone: 2 * 1024 * 1024 * 1024,
      bytesTotal: 2 * 1024 * 1024 * 1024,
      uploaded: 0,
      downloadRate: 0,
      uploadRate: 500,
      ratio: 0.2,
      peers: 1,
      seeds: 1,
      piecesDone: 10,
      piecesTotal: 10,
      etaSeconds: 0,
      seedRatioLimit: 2,
      seedTimeLimitMinutes: 4320,
      seedRule: 'both',
      seedingElapsedSeconds: 600,
      addedAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:05:00Z',
      files: [],
    },
    false,
  )

  it('runs pause and resume without confirmation and confirms destructive or download-starting actions', () => {
    expect(actionConfirmation(usenet, 'pause')).toBeNull()
    expect(actionConfirmation(usenet, 'resume')).toBeNull()
    expect(actionConfirmation(usenet, 'cancel')).toMatchObject({ title: 'Cancel this download?', confirmLabel: 'Cancel download' })
    expect(actionConfirmation(usenet, 'reject')).toMatchObject({ title: 'Cancel and blocklist?', confirmLabel: 'Cancel and blocklist' })
    expect(actionConfirmation(usenet, 'retry')).toMatchObject({ title: 'Download again?', destructive: false })
  })

  it('warns about hit-and-run when stopping seeding on a private torrent and names file size on delete', () => {
    const stop = actionConfirmation(privateTorrent, 'stopSeeding')
    expect(stop?.destructive).toBe(true)
    expect(stop?.message).toContain('hit-and-run')

    const del = actionConfirmation(privateTorrent, 'delete')
    expect(del?.message).toContain('2.0 GB')
    expect(del?.message).toContain('stops seeding')
  })
})

describe('seed limit helpers', () => {
  it('picks an exact time unit, describes limit origins, and sends only edited limits', () => {
    expect(pickSeedTimeUnit(4320, false)).toBe('days')
    expect(pickSeedTimeUnit(180, true)).toBe('h')
    expect(pickSeedTimeUnit(95, true)).toBe('min')
    expect(pickSeedTimeUnit(0, true)).toBe('days')
    expect(pickSeedTimeUnit(0, false)).toBe('min')

    expect(seedOriginText({ seedRatioFrom: 'default', seedTimeFrom: 'default' })).toBe('From the defaults.')
    expect(seedOriginText({ seedRatioFrom: 'torrent', seedTimeFrom: 'source' })).toBe('Ratio set for this torrent, time from its Torznab source.')
    expect(seedOriginText({})).toBe('')

    expect(seedLimitChanges({ seedRatioLimit: 2, seedTimeLimitMinutes: 4320 }, 2, 4320)).toEqual({})
    expect(seedLimitChanges({ seedRatioLimit: 2, seedTimeLimitMinutes: 4320 }, 3.5, 4320)).toEqual({ seedRatioLimit: 3.5 })
    expect(seedLimitChanges({ seedRatioLimit: 2, seedTimeLimitMinutes: 4320 }, 2, 1440)).toEqual({ seedTimeLimitMinutes: 1440 })
  })
})
