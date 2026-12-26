import type { Job, TorrentJob } from '@/api/downloads'
import type { Alert } from '@/api/operations'
import type { MediaRequest } from '@/api/requests'
import { failedDownloads, headline, serverWarnings, type NeedsYou } from '@/ui/needs-you'

// The status vocabulary lives beside its animated dot, which needs native Reanimated.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const alert = (patch: Partial<Alert>): Alert => ({ name: 'job_stuck', enabled: true, severity: 'warning', firing: true, value: 1, message: 'One job has not progressed.', ...patch })

describe('server warnings', () => {
  it('lists critical ones first and says where the phone cannot help', () => {
    const rows = serverWarnings([alert({}), alert({ name: 'db_health', severity: 'critical', message: 'No answer twice.' })], undefined, true)
    expect(rows.map((row) => [row.title, row.tone, row.downloads, row.detail])).toEqual([
      ['Database unreachable', 'destructive', false, 'No answer twice. Open System health in the web app.'],
      ['Stuck downloads', 'signal', true, 'One job has not progressed.'],
    ])
    expect(serverWarnings([alert({})], undefined, false)[0]).toMatchObject({ downloads: false, detail: 'One job has not progressed. Open System health in the web app.' })
  })

  it('names a disk-space hold once, whether or not an alert already does', () => {
    expect(serverWarnings([], '3 GB free, needs 8 GB', true).map((row) => row.title)).toEqual(['Waiting for disk space'])
    expect(serverWarnings([alert({ name: 'filesystem_low_space' })], '3 GB free', true).map((row) => row.title)).toEqual(['Low disk space'])
  })
})

it('counts failures nobody has dealt with, by the name the library knows', () => {
  const job = (patch: Partial<Job>) => ({ title: 'Heat.1995', status: 'downloading', ...patch }) as Job
  const torrent = (patch: Partial<TorrentJob>) => ({ name: 'Severance.S01', infoHash: 'abc', status: 'downloading', ...patch }) as TorrentJob
  const link = { mediaType: 'movie', libraryId: 'm1', title: 'Heat', import: 'failed' } as const
  expect(
    failedDownloads(
      [job({}), job({ status: 'failed' }), job({ status: 'failed', replaced: true }), job({ status: 'completed', link })],
      [torrent({}), torrent({ status: 'seeding', processing: { state: 'failed' } as TorrentJob['processing'] }), torrent({ status: 'failed', processing: { state: 'running' } as TorrentJob['processing'] })],
    ),
  ).toEqual(['Heat.1995', 'Heat', 'Severance.S01'])
})

describe('the line on Home', () => {
  const request = (userName: string, title: string, mediaType: MediaRequest['mediaType'] = 'movie') => ({ userId: userName, userName, title, mediaType }) as MediaRequest
  const warning = serverWarnings([alert({})], undefined, true)[0]
  const line = (patch: Partial<NeedsYou>) => {
    const waiting = { requests: [], warnings: [], failed: [], ...patch }
    return headline({ ...waiting, count: waiting.requests.length + waiting.warnings.length + waiting.failed.length })
  }

  it('names the person and the title when there is one of each, and counts otherwise', () => {
    expect(line({ requests: [request('Sam', 'Heat')] })).toBe('Sam asked for Heat')
    expect(line({ requests: [request('Sam', 'Heat'), request('Sam', 'Ronin')] })).toBe('Sam asked for 2 movies')
    expect(line({ requests: [request('Sam', 'Heat'), request('Sam', 'Severance', 'tv')] })).toBe('Sam asked for 2 titles')
    expect(line({ requests: [request('Sam', 'Heat'), request('Kim', 'Ronin')] })).toBe('2 requests to review')
    expect(line({ failed: ['Heat'] })).toBe('Heat failed to download')
    expect(line({ failed: ['Heat', 'Ronin'] })).toBe('2 downloads failed')
    expect(line({ warnings: [warning] })).toBe('Stuck downloads')
    expect(line({ warnings: [warning], failed: ['Heat'] })).toBe('2 things need you')
  })
})
