import { ApiError, createClient } from '@/api/client'
import {
  cancelDownload,
  cancelTorrent,
  getPolicy,
  getStorage,
  getTorrent,
  listDownloads,
  listTorrents,
  pauseAllDownloads,
  pauseDownload,
  pauseTorrent,
  recheckTorrent,
  rejectDownload,
  rejectTorrent,
  removeTorrent,
  resumeAllDownloads,
  resumeDownload,
  resumeTorrent,
  retryDownload,
  savePolicy,
  setTorrentLimits,
  type JobLink,
  type TransferPolicyConfig,
} from '@/api/downloads'

type Answer = unknown | number

function server(answer: (url: string, init: RequestInit) => Answer) {
  const calls: { url: string; method: string; body: unknown }[] = []
  const fetcher = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body })
    const result = answer(url, init)
    return typeof result === 'number' ? new Response('{"error":"torrent not found"}', { status: result }) : new Response(JSON.stringify(result), { status: 200 })
  }) as unknown as typeof fetch
  return { calls, client: createClient({ serverURL: 'http://nas:8080/', token: 't' }, fetcher) }
}

const link: JobLink = { mediaType: 'movie', libraryId: 'm1', title: 'Heat', import: 'pending' }

describe('downloads API', () => {
  it('lists Usenet jobs with recent history', async () => {
    const { calls, client } = server(() => [])
    await listDownloads(client)
    expect(calls[0].url).toBe('http://nas:8080/api/v1/downloads?protocol=usenet&limit=25')
  })

  it('joins the library link onto torrents the library grabbed', async () => {
    const { calls, client } = server((url) =>
      url.includes('/torrents')
        ? { jobs: [{ id: 'a', name: 'Heat.1995', releaseId: 'old-grab' }, { id: 'b', name: 'by.hand' }] }
        : [
            { id: 'a', link },
            { id: 'x', link: { ...link, libraryId: 'other' } },
          ],
    )
    const torrents = await listTorrents(client)
    expect(torrents.map((torrent) => [torrent.id, torrent.link?.libraryId])).toEqual([
      ['a', 'm1'],
      ['b', undefined],
    ])
    expect(calls.map((call) => call.url)).toEqual(['http://nas:8080/api/v1/torrents', 'http://nas:8080/api/v1/downloads?protocol=torrent&limit=100'])
  })

  it('uses the native torrent links without a duplicate queue request, escapes detail IDs, and normalizes missing peers', async () => {
    const { calls, client } = server((url) => (url.includes('/torrents/') ? { job: { id: 'a/b' }, peers: null } : { jobs: [{ id: 'a/b', link }] }))
    expect((await listTorrents(client))[0].link).toEqual(link)
    expect((await getTorrent(client, 'a/b')).peers).toEqual([])
    expect(calls.map(({ method, url }) => [method, url])).toEqual([
      ['GET', 'http://nas:8080/api/v1/torrents'],
      ['GET', 'http://nas:8080/api/v1/torrents/a%2Fb'],
    ])
  })

  it('surfaces the server sentence and status kind', async () => {
    const { client } = server(() => 403)
    await expect(getStorage(client)).rejects.toEqual(new ApiError('forbidden', 'torrent not found', 403))
  })

  it('normalizes null policy windows and days on read, pause, resume, and save', async () => {
    const config: TransferPolicyConfig = {
      paused: false,
      timezone: 'Europe/Berlin',
      connectionMbps: 500,
      limit: { mode: 'kbps', value: 5120 },
      scheduleEnabled: true,
      outsideSchedule: 'normal',
      windows: [{ id: 'w1', name: 'Work', days: [1, 2], start: '09:00', end: '17:00', action: 'paused', limit: { mode: 'unlimited', value: 0 } }],
    }
    const raw = {
      config: { ...config, windows: null },
      effective: { paused: false, reason: 'schedule off allows unlimited', limitBytesPerSecond: 0 },
    }
    const { calls, client } = server((url) =>
      url.endsWith('/pause')
        ? { ...raw, config: { ...config, paused: true, windows: [{ ...config.windows[0], days: null }] } }
        : raw,
    )
    expect((await getPolicy(client)).config.windows).toEqual([])
    expect((await pauseAllDownloads(client)).config.windows[0].days).toEqual([])
    expect((await resumeAllDownloads(client)).config.windows).toEqual([])
    expect((await savePolicy(client, config)).config.windows).toEqual([])
    expect(calls.map(({ method, url, body }) => [method, url, body])).toEqual([
      ['GET', 'http://nas:8080/api/v1/downloads/policy', undefined],
      ['POST', 'http://nas:8080/api/v1/downloads/pause', '{}'],
      ['POST', 'http://nas:8080/api/v1/downloads/resume', '{}'],
      ['PUT', 'http://nas:8080/api/v1/downloads/policy', JSON.stringify(config)],
    ])
  })

  it('sends per-transfer Usenet and torrent controls with escaped IDs', async () => {
    const { calls, client } = server(() => ({ id: 'a/b' }))
    await pauseDownload(client, 'a/b')
    await resumeDownload(client, 'a/b')
    await cancelDownload(client, 'a/b')
    await rejectDownload(client, 'a/b')
    await retryDownload(client, 'a/b')
    await pauseTorrent(client, 'a/b')
    await resumeTorrent(client, 'a/b')
    await cancelTorrent(client, 'a/b')
    await rejectTorrent(client, 'a/b')
    await recheckTorrent(client, 'a/b')
    await setTorrentLimits(client, 'a/b', { seedRatioLimit: 2, seedTimeLimitMinutes: null })
    await removeTorrent(client, 'a/b', true)
    expect(calls.map(({ method, url, body }) => [method, url, body])).toEqual([
      ['POST', 'http://nas:8080/api/v1/downloads/a%2Fb/pause', '{}'],
      ['POST', 'http://nas:8080/api/v1/downloads/a%2Fb/resume', '{}'],
      ['POST', 'http://nas:8080/api/v1/downloads/a%2Fb/cancel', '{}'],
      ['POST', 'http://nas:8080/api/v1/downloads/a%2Fb/reject', '{}'],
      ['POST', 'http://nas:8080/api/v1/downloads/a%2Fb/retry', '{}'],
      ['POST', 'http://nas:8080/api/v1/torrents/a%2Fb/pause', '{}'],
      ['POST', 'http://nas:8080/api/v1/torrents/a%2Fb/resume', '{}'],
      ['POST', 'http://nas:8080/api/v1/torrents/a%2Fb/cancel', '{}'],
      ['POST', 'http://nas:8080/api/v1/torrents/a%2Fb/reject', '{}'],
      ['POST', 'http://nas:8080/api/v1/torrents/a%2Fb/recheck', '{}'],
      ['PUT', 'http://nas:8080/api/v1/torrents/a%2Fb/limits', JSON.stringify({ seedRatioLimit: 2, seedTimeLimitMinutes: null })],
      ['DELETE', 'http://nas:8080/api/v1/torrents/a%2Fb?files=true', undefined],
    ])
  })
})
