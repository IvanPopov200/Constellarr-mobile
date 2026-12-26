import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'

import { findAlbums, requestAlbum, type AlbumResult } from '@/api/requests'
import { useApi, useSession } from '@/session/session'
import { Button } from '@/ui/button'
import { confirm, notify } from '@/ui/confirm'
import { List, ListRow } from '@/ui/list'
import { Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { SkeletonRows } from '@/ui/skeleton'
import { Text } from '@/ui/text'

// Asks the server's owner for an album, after a confirmation; shown only to those who may.
export function RequestAlbum({ album, size = 'sm' }: { album: AlbumResult; size?: 'sm' | 'md' }) {
  const client = useApi()
  const { can } = useSession()
  const queries = useQueryClient()
  const router = useRouter()
  const submit = useMutation({ mutationFn: () => requestAlbum(client, album) })
  if (!can('requests.write')) return null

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

  return <Button label={size === 'sm' ? 'Request' : 'Request album'} accessibilityLabel={`Request ${album.title}`} size={size} variant={size === 'sm' ? 'outline' : 'primary'} pill busy={submit.isPending} onPress={ask} />
}

// What MusicBrainz finds for a search, through Constellarr, to request what the library does not have.
export function AlbumFinds({ text, downloaded }: { text: string; downloaded: ReadonlySet<string> }) {
  const client = useApi()
  const results = useQuery({ queryKey: ['requests', 'albums', text], queryFn: ({ signal }) => findAlbums(client, text, signal) })
  return (
    <QueryView query={results} loading={<SkeletonRows rows={3} label="Searching albums" />} empty={{ when: (hits) => hits.length === 0, title: 'No albums found', note: `Nothing matches “${text}”.` }}>
      {(hits) => (
        <List>
          {hits.map((album) => (
            <ListRow
              key={album.musicBrainzId}
              title={album.title}
              subtitle={[album.artistName, album.year > 0 ? String(album.year) : ''].filter(Boolean).join(' · ') || 'Album'}
              leading={<Poster title={album.title} kind="music" width={48} />}
              trailing={
                downloaded.has(album.musicBrainzId.toLowerCase()) ? (
                  <Text variant="label" tone="success">
                    In library
                  </Text>
                ) : (
                  <RequestAlbum album={album} />
                )
              }
              wrap
            />
          ))}
        </List>
      )}
    </QueryView>
  )
}
