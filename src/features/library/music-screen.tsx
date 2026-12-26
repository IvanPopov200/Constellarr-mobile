import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { coverPath, musicPlayback, type Album, type Artist } from '@/api/music'
import { AlbumFinds, RequestAlbum } from '@/features/library/album-request'
import { AlbumShelf, useShelf, type Shelved } from '@/features/library/album-shelf'
import { AlbumTile } from '@/features/library/album-tile'
import { albumCount, albumStatus, downloadedAlbumIds, favouriteMusic, missingAlbums, musicItems } from '@/features/library/music'
import { PlayControls, useAlbumSongs, useMusicActions, type MusicActions } from '@/features/library/music-play'
import { useFavouriteItems } from '@/player'
import { useApi, useSession } from '@/session/session'
import { colors, space } from '@/theme/tokens'
import { NoAccess } from '@/ui/access'
import { Ambient } from '@/ui/ambient'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { MediaRail } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { formatRelative, unknown } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { newAlbums, useArtists, usePlayedAlbums } from '@/ui/music-library'
import { usePlaybackSupported } from '@/ui/playback-support'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { Recommendations } from '@/ui/recommendations'
import { RoundButton } from '@/ui/round-button'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SearchInput } from '@/ui/search-input'
import { SectionHeader } from '@/ui/section-header'
import { useSettled } from '@/ui/settled'
import { SkeletonPosters } from '@/ui/skeleton'
import { statuses } from '@/ui/status'
import { TabHeader } from '@/ui/tab-header'
import { Text } from '@/ui/text'

const shelved = 10
const shownNew = 12
const foundArtists = 4
const foundAlbums = 12

export function MusicScreen() {
  const { can } = useSession()
  if (can('library.read')) return <Music />
  return <NoAccess tab="Music" title="No music here" note="Your role doesn’t include the library. Ask an administrator to add it." />
}

function Music() {
  const queries = useQueryClient()
  const { can } = useSession()
  const artists = useArtists()
  const played = usePlayedAlbums(artists.data)
  const [search, setSearch] = useState<string>()
  const fresh = newAlbums(artists.data)
  const shelf: Shelved[] =
    played.length > 0
      ? played.slice(0, shelved).map(({ album, playedAt }) => {
          const when = formatRelative(playedAt)
          return { album, note: [album.artistName, when !== unknown && `Last played ${when}`].filter(Boolean).join(' · ') }
        })
      : fresh.slice(0, shelved).map(({ album }) => ({ album, note: `${album.artistName} · New in your library` }))
  const [chosen, choose] = useShelf(shelf.length)
  // Of the tab, not of the album in front, so swiping on does not call off a start that is still loading.
  const actions = useMusicActions()
  const searching = search !== undefined
  const refresh = () => Promise.all([artists.refetch(), queries.invalidateQueries({ queryKey: ['playback', 'recent'] }), queries.invalidateQueries({ queryKey: ['recommendations', 'music'] })])

  return (
    <Screen top="none" onRefresh={refresh}>
      {!searching && shelf.length > 0 && <Ambient cover={coverPath(shelf[chosen].album)} height={500} />}
      <View style={styles.header}>
        <TabHeader title="Music">
          <RoundButton label={searching ? 'Close search' : 'Search music'} ios={searching ? 'xmark' : 'magnifyingglass'} android={searching ? 'close' : 'search'} onPress={() => setSearch(searching ? undefined : '')} />
        </TabHeader>
        {searching && <SearchInput value={search} onChangeText={setSearch} placeholder="Search albums and artists" autoFocus />}
      </View>
      {searching ? (
        <Found library={artists.data ?? []} search={search} />
      ) : (
        <QueryView
          query={artists}
          loading={<SkeletonPosters square count={6} label="Loading music" />}
          empty={{ when: (data) => data.length === 0, title: 'No music yet', note: can('requests.write') ? 'Search for an album to request it, or add artists in the web app.' : 'Add artists and albums from the web app.' }}>
          {(library) => (
            <>
              {shelf.length > 0 && (
                <View style={styles.lead}>
                  <AlbumShelf albums={shelf} chosen={chosen} onChoose={choose} />
                  <Chosen {...shelf[chosen]} actions={actions} />
                </View>
              )}
              <Collection library={library} />
              <NewAlbums albums={(played.length > 0 ? fresh : fresh.slice(shelved)).slice(0, shownNew).map(({ album }) => album)} />
              <Missing library={library} played={played.map(({ album }) => album.artistId)} />
            </>
          )}
        </QueryView>
      )}
      {!searching && <Recommendations scope="music" />}
    </Screen>
  )
}

function Chosen({ album, note, actions }: Shelved & { actions: MusicActions }) {
  const songs = useAlbumSongs()
  return (
    <>
      <View style={styles.names}>
        <Text variant="heading" accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {album.title}
        </Text>
        <Text numberOfLines={1} style={styles.note}>
          {note}
        </Text>
      </View>
      <PlayControls title={album.title} actions={actions} songs={(signal) => songs(album.id, signal)} />
    </>
  )
}

const Count = ({ of }: { of: number | undefined }) =>
  of === undefined ? null : (
    <Text variant="label" tone="mutedForeground" style={styles.count}>
      {of.toLocaleString()}
    </Text>
  )

function Collection({ library }: { library: Artist[] }) {
  const client = useApi()
  const supported = usePlaybackSupported('music') === 'supported'
  const { data: hearts } = useFavouriteItems(supported).query
  const { data: held } = useQuery({ queryKey: ['music', 'playback'], queryFn: ({ signal }) => musicPlayback(client, signal), enabled: supported })
  const kept = hearts && held ? favouriteMusic(hearts, held, library) : undefined
  return (
    <List>
      <ListRow title="Albums" leading={<Icon ios="square.stack" android="album" size={20} tone="mutedForeground" />} trailing={<Count of={musicItems(library, 'albums', '').length} />} href={routes.albums} chevron />
      <ListRow title="Artists" leading={<Icon ios="music.mic" android="artist" size={20} tone="mutedForeground" />} trailing={<Count of={library.length} />} href={routes.artists} chevron />
      <ListRow title="Favourites" leading={<Icon ios="heart" android="favorite" size={20} tone="mutedForeground" />} trailing={<Count of={kept && kept.songs.length + kept.albums.length} />} href={routes.favourites} chevron />
    </List>
  )
}

function NewAlbums({ albums }: { albums: Album[] }) {
  if (albums.length === 0) return null
  return <MediaRail title="New albums" items={albums} keyOf={(album) => album.id} render={(album) => <AlbumTile album={album} subtitle={album.artistName} width={140} />} />
}

// What the artists the person plays have made that the library lacks, with the way to get it that their role allows.
function Missing({ library, played }: { library: Artist[]; played: string[] }) {
  const router = useRouter()
  const { can } = useSession()
  const heard = library.filter((artist) => played.includes(artist.id))
  const albums = missingAlbums(heard.length > 0 ? heard : library)
  const choose = can('library.write')
  if (albums.length === 0 || (!choose && !can('requests.write'))) return null
  return (
    <View style={styles.section}>
      <SectionHeader title={heard.length > 0 ? 'Missing from artists you play' : 'Missing from your artists'} />
      <List>
        {albums.map((album) => (
          <ListRow
            key={album.id}
            title={album.title}
            subtitle={[album.artistName, album.year > 0 && String(album.year)].filter(Boolean).join(' · ')}
            leading={
              <View style={styles.absent}>
                <Poster src={coverPath(album)} title={album.title} kind="music" width={48} />
              </View>
            }
            href={routes.album(album.id)}
            menu={
              choose ? (
                <Button
                  label="Get"
                  accessibilityLabel={`Choose a release of ${album.title}`}
                  size="sm"
                  variant="outline"
                  icon={<Icon ios="arrow.down.to.line" android="download" size={14} />}
                  onPress={() => router.push(routes.manage({ kind: 'album', id: album.id }, { releases: true }))}
                />
              ) : (
                <RequestAlbum album={album} />
              )
            }
          />
        ))}
      </List>
    </View>
  )
}

// What a search finds in the library, then what can be requested.
function Found({ library, search }: { library: Artist[]; search: string }) {
  const { can } = useSession()
  const text = useSettled(search.trim())
  if (!search.trim()) return null
  const artists = (musicItems(library, 'artists', search) as Artist[]).slice(0, foundArtists)
  const albums = (musicItems(library, 'albums', search) as Album[]).slice(0, foundAlbums)
  const requests = can('requests.write')
  return (
    <>
      {artists.length + albums.length > 0 ? (
        <List>
          {artists.map((artist) => (
            <ListRow key={artist.id} title={artist.name} subtitle={albumCount(artist.albums ?? [])} leading={<Avatar name={artist.name} size={48} />} href={routes.artist(artist.id)} chevron />
          ))}
          {albums.map((album) => {
            const status = albumStatus(album)
            return (
              <ListRow
                key={album.id}
                title={album.title}
                subtitle={[album.artistName, status !== statuses.downloaded && status.label].filter(Boolean).join(' · ')}
                leading={<Poster src={coverPath(album)} title={album.title} kind="music" width={48} />}
                href={routes.album(album.id)}
                chevron
              />
            )
          })}
        </List>
      ) : (
        <EmptyState title="Not in your library" note={requests ? undefined : `Nothing matches “${search.trim()}”.`} />
      )}
      {requests && text !== '' && (
        <View style={styles.section}>
          <SectionHeader title="Request an album" />
          <AlbumFinds text={text} downloaded={downloadedAlbumIds(library)} />
        </View>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  header: { gap: space.md + 2 },
  lead: { gap: space.lg },
  names: { alignItems: 'center', gap: 2, marginTop: -space.xl },
  title: { fontSize: 20, lineHeight: 26 },
  note: { fontSize: 14, lineHeight: 20, color: 'rgba(245,245,247,0.78)' },
  count: { fontSize: 14, lineHeight: 19, fontVariant: ['tabular-nums'], color: colors.mutedForeground },
  section: { gap: space.md },
  absent: { opacity: 0.6 },
})
