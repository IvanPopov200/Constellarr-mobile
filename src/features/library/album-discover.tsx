import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { findAlbums, requestAlbum, type AlbumResult } from '@/api/requests'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { confirm, notify } from '@/ui/confirm'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { SearchInput } from '@/ui/search-input'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'

function useSettled(value: string, ms = 350) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return value ? settled : ''
}

function AlbumResultRow({ album, downloaded }: { album: AlbumResult; downloaded: boolean }) {
  const client = useApi()
  const { can } = useSession()
  const queries = useQueryClient()
  const router = useRouter()
  const submit = useMutation({ mutationFn: () => requestAlbum(client, album) })

  const ask = () =>
    confirm({
      title: `Request ${album.title}?`,
      message: 'Your server will receive a request for this album.',
      confirmLabel: 'Request',
      destructive: false,
      action: async () => {
        const result = await submit.mutateAsync()
        void queries.invalidateQueries({ queryKey: ['requests'] })
        if (result?.id && can('requests.read')) router.push(routes.request(result.id))
        else notify('Request sent', album.title)
      },
    })

  const subtitle = [album.artistName, album.year > 0 ? String(album.year) : ''].filter(Boolean).join(' · ') || 'Album'

  return (
    <ListRow
      title={album.title}
      subtitle={subtitle}
      leading={<Poster title={album.title} kind="music" width={48} />}
      trailing={
        downloaded ? (
          <Text variant="label" tone="success">
            In library
          </Text>
        ) : (
          <Button label="Request" accessibilityLabel={`Request ${album.title}`} size="sm" variant="outline" busy={submit.isPending} onPress={ask} />
        )
      }
      wrap
    />
  )
}

// Search MusicBrainz through Constellarr to request new albums.
export function AlbumDiscover({ downloaded }: { downloaded?: ReadonlySet<string> }) {
  const client = useApi()
  const { can } = useSession()
  const [search, setSearch] = useState('')
  const settled = useSettled(search.trim())
  const results = useQuery({
    queryKey: ['requests', 'albums', settled],
    queryFn: ({ signal }) => findAlbums(client, settled, signal),
    enabled: can('requests.write') && settled.length > 0,
  })

  if (!can('requests.write')) return null

  return (
    <View style={styles.section}>
      <SectionHeader title="Request an album" />
      <SearchInput value={search} onChangeText={setSearch} busy={results.isFetching} placeholder="Search albums and artists" />
      {settled.length === 0 ? (
        <Text variant="label" tone="mutedForeground">
          Search MusicBrainz to request an album for your server.
        </Text>
      ) : (
        <QueryView
          query={results}
          loading={<SkeletonRows rows={3} label="Searching albums" />}
          empty={{ when: (hits) => hits.length === 0, title: 'No albums found', note: `Nothing matches “${settled}”.` }}>
          {(hits) => (
            <List>
              {hits.map((album) => (
                <AlbumResultRow key={album.musicBrainzId} album={album} downloaded={Boolean(downloaded?.has(album.musicBrainzId.toLowerCase()))} />
              ))}
            </List>
          )}
        </QueryView>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  section: { gap: space.md },
})
