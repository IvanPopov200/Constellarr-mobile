import type { Album, Artist, MusicRelease } from '@/api/music'
import { albumCount, albumGroups, albumSongs, albumStatus, artistStatus, favouriteMusic, monitorOption, musicCount, missingAlbums, musicItems, releaseDetail, trackRows } from '@/features/library/music'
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
    [album({ status: 'failed', error: 'the import failed' }), statuses.failed('The import failed')],
    [album({ status: 'failed', error: 'release rejected by user' }), statuses.failed('Release rejected and blocklisted.')],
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

  it('offers albums and EPs nobody asked for yet, newest first', () => {
    const catalog = [
      artist({
        id: 'a1',
        albums: [
          album({ id: 'u-old', artistName: 'Alpha', title: 'Old', year: 1995, monitored: false, status: 'unmonitored', size: 0 }),
          album({ id: 'u-new', artistName: 'Alpha', title: 'New', year: 2024, monitored: false, status: 'unmonitored', size: 0 }),
          album({ id: 'u-ep', type: 'EP', artistName: 'Alpha', title: 'Short', year: 2020, monitored: false, status: 'unmonitored', size: 0 }),
          album({ id: 'u-single', type: 'Single', artistName: 'Alpha', title: 'Single', year: 2026, monitored: false, status: 'unmonitored', size: 0 }),
          album({ id: 'owned', artistName: 'Alpha', title: 'Owned', year: 2025, monitored: false, status: 'unmonitored', size: 10 }),
          album({ id: 'wanted', artistName: 'Alpha', title: 'Wanted', year: 2025, monitored: true, status: 'wanted', size: 0 }),
        ],
      }),
    ]
    expect(ids(missingAlbums(catalog))).toEqual(['u-new', 'u-ep', 'u-old'])
    expect(ids(missingAlbums(catalog, 1))).toEqual(['u-new'])
  })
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

describe('albumSongs', () => {
  const file = (path: string, format = 'flac') => ({ rootId: 'r', path, size: 1, format, bitrateKbps: 0, lossless: format === 'flac', score: 1, importedAt: '' })
  const track = (id: string, disc: number, number: number, path?: string) => ({ id, musicBrainzId: '', disc, number, title: `T${id}`, artist: '', durationMs: 60_000, file: path ? file(path) : undefined, missing: !path })
  const playback = (...tracks: { trackId?: string; path: string }[]) => ({ albumId: 'b', itemId: 'jb', tracks: tracks.map((t, i) => ({ ...t, disc: 1, number: i + 1, itemId: `j-${t.path}` })) })

  it('plays tracks with a file that Jellyfin has, disc by disc, and counts the files it lacks', () => {
    const tracked = album({ id: 'b', artistId: 'a', title: 'Two Discs', musicBrainzId: 'mb', tracks: [track('2a', 2, 1, '/2a.flac'), track('1a', 1, 1, '/1a.flac'), track('1b', 1, 2), track('1c', 1, 3, '/1c.flac')] })
    const { songs, missing } = albumSongs(tracked, playback({ trackId: '1a', path: '/1a.flac' }, { trackId: '2a', path: '/2a.flac' }))
    expect(songs.map((song) => song.key)).toEqual(['1a', '2a'])
    expect(songs[0]).toEqual({ key: '1a', title: 'T1a', artist: 'Artist', album: 'Two Discs', duration: 60, cover: '/api/v1/music/albums/b/cover', itemId: 'j-/1a.flac', albumItemId: 'jb', format: 'flac', lossless: true, albumId: 'b', artistId: 'a' })
    // 1b has no file, so only 1c is one Jellyfin lacks.
    expect(missing).toBe(1)
  })

  it('matches files by path on an album without a tracklist and leaves out missing files', () => {
    const files = [{ ...file('/m/01.mp3', 'mp3'), disc: 1, number: 1, trackTitle: 'One' }, { ...file('/m/02.mp3', 'mp3'), disc: 1, number: 2, trackTitle: 'Two', missing: true }]
    const { songs, missing } = albumSongs(album({ files }), playback({ path: '/m/01.mp3' }))
    expect(songs).toMatchObject([{ key: '/m/01.mp3', title: 'One', itemId: 'j-/m/01.mp3', format: 'mp3', lossless: false, cover: null }])
    expect(missing).toBe(0)
  })

  it('reads the format from the album\'s files when a present track carries no file of its own, as the server sends it', () => {
    const files = [{ ...file('/m/1-01.wv', 'wavpack'), disc: 1, number: 1, trackTitle: 'One' }]
    const { songs } = albumSongs(album({ tracks: [{ ...track('t1', 1, 1), missing: false }], files }), playback({ trackId: 't1', path: '/m/1-01.wv' }))
    expect(songs).toMatchObject([{ key: 't1', format: 'wavpack', lossless: false }])
  })

  it('has nothing to play when Jellyfin has none of the files', () => {
    expect(albumSongs(album({ tracks: [track('1', 1, 1, '/1.flac')] }), playback())).toEqual({ songs: [], missing: 1 })
  })
})

it('reads an unmonitored artist as monitoring nothing, whatever option it kept', () => {
  expect(monitorOption(artist({ monitored: false, monitorOption: 'all' }))).toBe('none')
  expect(monitorOption(artist({ monitorOption: '' }))).toBe('all')
})

describe('favouriteMusic', () => {
  const library = [artist({ albums: [album({ id: 'b1', title: 'First', artistName: 'Band', musicBrainzId: 'mb1' }), album({ id: 'b2', title: 'Second' })] })]
  const held = [
    { albumId: 'b1', artistId: 'a', itemId: 'jb1' },
    { albumId: 'b2', artistId: 'a', itemId: 'jb2' },
    // Jellyfin holds it for an album the library has since dropped.
    { albumId: 'gone', artistId: 'a', itemId: 'jgone' },
  ]
  const wma = { Container: 'asf', MediaStreams: [{ Type: 'Audio', Codec: 'wmav2' }] }

  it('links songs and albums to Constellarr, in Jellyfin’s order, and counts what exists only in Jellyfin', () => {
    const { songs, albums, outside } = favouriteMusic(
      [
        { Id: 's1', Type: 'Audio', Name: 'Alpha', AlbumId: 'jb1', Artists: ['Band', 'Guest'], RunTimeTicks: 2_400_000_000, MediaSources: [wma] },
        { Id: 's2', Type: 'Audio', Name: 'Bravo', AlbumId: 'jelsewhere', MediaSources: [wma] },
        { Id: 's3', Type: 'Audio', Name: 'Charlie', AlbumId: 'jgone' },
        { Id: 's4', Type: 'Audio', Name: 'Delta', AlbumId: 'jb2', AlbumArtist: 'Artist' },
        { Id: 'jb2', Type: 'MusicAlbum', Name: 'Second' },
        { Id: 'jother', Type: 'MusicAlbum', Name: 'Not managed' },
      ],
      held,
      library,
    )
    expect(songs).toEqual([
      { key: 's1', title: 'Alpha', artist: 'Band, Guest', album: 'First', duration: 240, cover: '/api/v1/music/albums/b1/cover', itemId: 's1', albumItemId: 'jb1', format: 'wma', lossless: false, albumId: 'b1', artistId: 'a' },
      expect.objectContaining({ key: 's4', artist: 'Artist', album: 'Second', duration: 0, cover: null, format: '', albumId: 'b2' }),
    ])
    expect(albums.map((item) => item.id)).toEqual(['b2'])
    expect(outside).toBe(3)
  })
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
})
