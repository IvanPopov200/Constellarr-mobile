import type { Job } from '@/api/downloads'
import type { Album, Artist, MusicRelease } from '@/api/music'
import { albumAutoSearchWarning, albumCount, albumGroups, albumStatus, artistStatus, describeMusicAutoSearch, monitorOption, monitorWarning, musicCount, musicItems, refreshWarning, releaseDetail, trackRows } from '@/features/library/music'
import { statuses } from '@/ui/status'

// The status words come with their label component, whose pulse needs the native animation runtime.
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))

const album = (patch: Partial<Album>): Album => ({
  id: 'b',
  artistId: 'a',
  artistName: 'Artist',
  musicBrainzId: '',
  title: 'Album',
  year: 2020,
  releaseDate: '',
  type: 'album',
  monitored: true,
  profileId: 'standard',
  rootId: 'r',
  tracks: [],
  files: [],
  format: '',
  score: 0,
  size: 0,
  coverPath: '',
  status: 'wanted',
  error: '',
  addedAt: '',
  updatedAt: '',
  lastSearchAt: null,
  ...patch,
})

const artist = (patch: Partial<Artist>): Artist => ({
  id: 'a',
  musicBrainzId: '',
  name: 'Artist',
  sortName: '',
  disambiguation: '',
  country: '',
  type: '',
  monitored: true,
  monitorOption: 'all',
  profileId: '',
  rootId: '',
  albums: [],
  status: 'available',
  error: '',
  addedAt: '',
  updatedAt: '',
  lastSearchAt: null,
  lastRefreshAt: null,
  ...patch,
})

describe('albumStatus', () => {
  const now = new Date('2026-12-07T12:00:00Z')

  it.each([
    [album({ status: 'available', size: 1 }), statuses.downloaded],
    [album({ status: 'downloading' }), statuses.downloading()],
    [album({ status: 'cutoff-unmet', size: 1 }), statuses.upgradeWanted],
    [album({ status: 'failed', error: 'the import failed' }), statuses.failed('the import failed')],
    [album({ status: 'wanted' }), statuses.missing],
    [album({ status: 'unmonitored', monitored: false }), statuses.unmonitored],
    [album({ status: 'unmonitored', monitored: false, size: 5 }), statuses.downloaded],
    // A paused download is not missing, even with no files yet.
    [album({ status: 'paused' }), statuses.paused],
    [album({ status: 'cancelled' }), statuses.missing],
    [album({ status: 'cancelled', monitored: false }), statuses.unmonitored],
  ])('reads %#', (input, expected) => {
    expect(albumStatus(input, now)).toEqual(expected)
  })

  it('says coming soon for a monitored album not yet released', () => {
    expect(albumStatus(album({ releaseDate: '2027-02-01' }), now)).toEqual(statuses.comingSoon('2027-02-01'))
    expect(albumStatus(album({ releaseDate: '2026-02-01' }), now)).toEqual(statuses.missing)
  })
})

describe('artistStatus', () => {
  it('names an upgrade only when nothing is missing outright', () => {
    expect(artistStatus(artist({ status: 'wanted', albums: [album({ status: 'cutoff-unmet' })] }))).toEqual(statuses.upgradeWanted)
    expect(artistStatus(artist({ status: 'wanted', albums: [album({ status: 'cutoff-unmet' }), album({ status: 'wanted' })] }))).toEqual(statuses.missing)
  })

  it.each([
    ['downloading', statuses.downloading()],
    ['paused', statuses.paused],
    ['failed', statuses.failed()],
    ['available', statuses.downloaded],
    ['unmonitored', statuses.unmonitored],
  ])('reads %s', (status, expected) => {
    expect(artistStatus(artist({ status }))).toEqual(expected)
  })
})

describe('musicItems', () => {
  const library = [
    artist({ id: 'z', name: 'Zola', sortName: 'Zola', albums: [album({ id: 'z1', artistName: 'Zola', title: 'Late', year: 2021, status: 'available', size: 1 })] }),
    artist({
      id: 'b',
      name: 'The Beatles',
      sortName: 'Beatles, The',
      albums: [
        album({ id: 'b2', artistName: 'The Beatles', title: 'Abbey Road', year: 1969, status: 'wanted' }),
        album({ id: 'b1', artistName: 'The Beatles', title: 'Help!', year: 1965, status: 'available', size: 1 }),
        album({ id: 'b3', artistName: 'The Beatles', title: 'Let It Be', year: 1970, status: 'wanted', monitored: false }),
      ],
    }),
  ]
  const ids = (items: { id: string }[]) => items.map((item) => item.id)

  it('lists albums by artist then year', () => {
    expect(ids(musicItems(library, 'albums', ''))).toEqual(['b1', 'b2', 'b3', 'z1'])
  })

  it('keeps only monitored albums the server would call wanted', () => {
    expect(ids(musicItems(library, 'wanted', ''))).toEqual(['b2'])
  })

  it('counts each view without sorting it', () => {
    expect([musicCount(library, 'albums'), musicCount(library, 'artists'), musicCount(library, 'wanted')]).toEqual([4, 2, 1])
  })

  it('sorts artists by sort name and searches album and artist names', () => {
    expect(ids(musicItems(library, 'artists', ''))).toEqual(['b', 'z'])
    expect(ids(musicItems(library, 'artists', 'beatles,'))).toEqual(['b'])
    expect(ids(musicItems(library, 'albums', '  ABBEY '))).toEqual(['b2'])
    expect(ids(musicItems(library, 'albums', 'zola'))).toEqual(['z1'])
  })
})

it('asks before monitoring or refreshing that can queue downloads', () => {
  expect(monitorWarning('all', 'Björk')).toMatch(/^Every album by Björk will be monitored.*may then queue downloads automatically/)
  expect(monitorWarning('missing', 'Björk')).toMatch(/without files will be monitored and searched for/)
  expect(monitorWarning('future', 'Björk')).toMatch(/^New releases by Björk will be monitored and searched for/)
  expect(monitorWarning('none', 'Björk')).toBeNull()
  expect(refreshWarning(artist({ name: 'Björk', monitored: true, monitorOption: 'future' }))).toMatch(/^New releases by Björk found on MusicBrainz will be added as monitored albums/)
  expect(refreshWarning(artist({ monitored: false, monitorOption: 'all' }))).toBeNull()
})

it('counts downloaded albums against the whole discography', () => {
  expect(albumCount([])).toBe('No albums yet')
  expect(albumCount([album({ size: 1 }), album({})])).toBe('1 of 2 albums')
  expect(albumCount([album({ size: 1 })])).toBe('1 album')
})

it('groups releases by kind, newest first, leaving empty groups out', () => {
  const groups = albumGroups([album({ id: 'old', year: 1990 }), album({ id: 'ep', type: 'EP' }), album({ id: 'new', year: 2024 })])
  expect(groups.map((group) => [group.title, group.albums.map((item) => item.id)])).toEqual([
    ['Albums', ['new', 'old']],
    ['Singles & EPs', ['ep']],
  ])
})

describe('trackRows', () => {
  it('marks tracks without a present file and speaks seconds', () => {
    const rows = trackRows(
      album({
        tracks: [
          { id: 't1', musicBrainzId: '', disc: 1, number: 1, title: 'One', artist: '', durationMs: 215_000, file: { rootId: 'r', path: '/a/01.flac', size: 1, format: 'flac', bitrateKbps: 0, lossless: true, score: 1, importedAt: '' } },
          { id: 't2', musicBrainzId: '', disc: 0, number: 2, title: 'Two', artist: '', durationMs: 0, missing: true },
        ],
      }),
    )
    expect(rows.map(({ key, disc, duration, hasFile }) => ({ key, disc, duration, hasFile }))).toEqual([
      { key: 't1', disc: 1, duration: 215, hasFile: true },
      { key: 't2', disc: 1, duration: 0, hasFile: false },
    ])
  })

  it('falls back to the files when there is no tracklist', () => {
    const file = { rootId: 'r', path: '/m/A/02 Song.mp3', size: 1, format: 'mp3', bitrateKbps: 320, lossless: false, score: 1, importedAt: '', disc: 1, number: 2, trackTitle: '' }
    expect(trackRows(album({ files: [file] }))).toMatchObject([{ title: '02 Song.mp3', number: 2, hasFile: true }])
  })
})

it('reads an unmonitored artist as monitoring nothing, whatever option it kept', () => {
  expect(monitorOption(artist({ monitored: false, monitorOption: 'all' }))).toBe('none')
  expect(monitorOption(artist({ monitorOption: '' }))).toBe('all')
})

describe('releases', () => {
  const release = (patch: Partial<MusicRelease>, allowed = true): MusicRelease => ({
    id: 'r',
    title: 'Artist - Album',
    size: 412 * 1024 ** 2,
    published: '',
    artist: '',
    album: '',
    year: 0,
    decision: { format: 'flac', bitrateKbps: 0, lossless: true, media: '', score: 0, rank: 0, allowed, upgrade: false, reasons: null, overridable: !allowed },
    ...patch,
  })

  it('describes quality, size, and source', () => {
    expect(releaseDetail(release({ source: 'NZBGeek' }))).toBe('FLAC · 412 MB · NZBGeek')
    expect(releaseDetail(release({ protocol: 'torrent', seeders: 1, decision: { ...release({}).decision, format: 'mp3', lossless: false, bitrateKbps: 320 } }))).toBe('MP3 320 kbps · 412 MB · Torrent · 1 seeder')
  })

  it('explains automatic search before downloading and notes when existing tracks may be replaced', () => {
    expect(albumAutoSearchWarning(album({ title: 'Homogenic', size: 0 }))).toBe(
      'Constellarr will search your indexers for Homogenic and immediately start downloading the best release that fits the quality profile.',
    )
    expect(albumAutoSearchWarning(album({ title: 'Homogenic', size: 100 }))).toMatch(/immediately start downloading the best upgrade.*may replace its existing tracks/)
  })

  it('summarizes automatic album search outcomes including considered count, server reason, and indexer failures', () => {
    const picked = release({ source: 'NZBGeek' })
    const job = { id: 'j1', title: picked.title } as Job
    expect(describeMusicAutoSearch({ grabbed: picked, job, considered: 3, failures: [] })).toEqual({
      tone: 'success',
      title: 'Download started',
      message: 'Artist - Album (FLAC · 412 MB · NZBGeek) is now queued to download.',
      warning: null,
    })
    expect(
      describeMusicAutoSearch({
        grabbed: null,
        considered: 4,
        reason: 'No release qualifies among the 4 found; the best was rejected: below cutoff.',
        failures: [{ indexer: 'Drunken', error: 'timed out' }],
      }),
    ).toEqual({
      tone: 'info',
      title: 'No release grabbed',
      message: 'Considered 4 releases. No release qualifies among the 4 found; the best was rejected: below cutoff.',
      warning: 'Not every indexer answered, so results may be missing. Drunken: timed out.',
    })
    expect(describeMusicAutoSearch({ grabbed: null, considered: 0, reason: 'No releases were found.', failures: [] })).toEqual({
      tone: 'info',
      title: 'No release grabbed',
      message: 'Considered 0 releases. No releases were found.',
      warning: null,
    })
  })
})
