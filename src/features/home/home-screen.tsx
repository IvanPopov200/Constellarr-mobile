import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { ApiError } from '@/api/client'
import type { JellyfinItem } from '@/api/home'
import { listMovies } from '@/api/movies'
import { coverPath } from '@/api/music'
import { listSeries } from '@/api/tv'
import { AlbumCard, ArrivalCard, ArrivalHero, NeedsLine, WatchCard, WatchHero } from '@/features/home/cards'
import { arrivals, resumables } from '@/features/home/home-model'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { initials } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { MediaRail } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { newAlbums, useArtists, usePlayedAlbums } from '@/ui/music-library'
import { useNeedsYou } from '@/ui/needs-you'
import { ErrorState } from '@/ui/query-view'
import { RoundButton } from '@/ui/round-button'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SkeletonPosters, SkeletonRows } from '@/ui/skeleton'
import { TabHeader } from '@/ui/tab-header'
import { Text } from '@/ui/text'
import { useWatching } from '@/ui/watching'

const shownAlbums = 6

function AccountButton() {
  const router = useRouter()
  const { user } = useSession()
  return (
    <RoundButton label="Account and settings" onPress={() => router.push(routes.account)}>
      <Text variant="label" maxFontSizeMultiplier={1.2} style={styles.initials}>
        {initials(user?.name ?? '')}
      </Text>
    </RoundButton>
  )
}

// Home without anything to lead with.
function Plain({ onRefresh, children }: { onRefresh?: () => Promise<unknown>; children: ReactNode }) {
  return (
    <Screen top="none" onRefresh={onRefresh}>
      <TabHeader title="Home">
        <AccountButton />
      </TabHeader>
      {children}
    </Screen>
  )
}

// What Home shows depends on the account, so it waits for the session to learn it; a server that cannot be reached says so.
export function HomeScreen() {
  const { user, unreachable, can, recheck } = useSession()
  const { waiting } = useNeedsYou()
  if (!user) return <Plain onRefresh={async () => recheck()}>{unreachable ? <ErrorState error={new ApiError('network', '')} onRetry={recheck} /> : <SkeletonRows />}</Plain>
  if (can('library.read')) return <Home needs={<NeedsLine waiting={waiting} />} />
  return (
    <Plain>
      <NeedsLine waiting={waiting} />
      <EmptyState title="Nothing to watch here" note="Your role doesn’t include the library. Ask an administrator to add it." />
    </Plain>
  )
}

function Home({ needs }: { needs: ReactNode }) {
  const client = useApi()
  const router = useRouter()
  const queries = useQueryClient()
  const insets = useSafeAreaInsets()
  const watching = useWatching()
  const movies = useQuery({ queryKey: ['movies', 'list'], queryFn: ({ signal }) => listMovies(client, signal) })
  const series = useQuery({ queryKey: ['tv', 'list'], queryFn: ({ signal }) => listSeries(client, signal) })
  const artists = useArtists()
  const played = usePlayedAlbums(artists.data)

  const library = [movies, series, artists]
  const goOn = resumables(watching.data ?? {}, played.slice(0, shownAlbums).map(({ album }) => album))
  const lead = goOn.find((entry) => entry.item !== undefined)
  const fresh = arrivals(movies.data, series.data, newAlbums(artists.data), coverPath)
  const newest = fresh.find((arrival) => arrival.kind !== 'music') ?? fresh[0]
  const failed = library.find((query) => query.isError)
  const refresh = () => Promise.all([watching.refetch(), ...library.map((query) => query.refetch()), queries.invalidateQueries({ queryKey: ['playback', 'recent'] })])
  // The library knows a matched title's IMDb id, by which its artwork is found.
  const imdbOf = ({ mediaType, libraryId }: JellyfinItem) => (mediaType === 'movie' ? movies.data : series.data)?.find((title) => title.id === libraryId)?.metadata.imdbId

  // Waiting for both keeps the newest arrival from leading for a moment before what was being watched takes its place.
  if (watching.isPending || (!lead && !newest && library.some((query) => query.isPending)))
    return (
      <Plain>
        <SkeletonPosters count={6} />
      </Plain>
    )
  if (!lead && !newest)
    return (
      <Plain onRefresh={refresh}>
        {needs}
        {failed ? (
          <ErrorState error={failed.error} onRetry={() => void refresh()} />
        ) : (
          <EmptyState title="Nothing here yet" note="What you watch, play and add shows up here." action={<Button label="Explore" onPress={() => router.navigate(routes.explore)} />} />
        )}
      </Plain>
    )

  const account = (
    <View style={[styles.account, { top: insets.top + space.xs }]}>
      <AccountButton />
    </View>
  )
  const rest = goOn.filter((entry) => entry !== lead)
  return (
    <Screen top="none" bleedTop onRefresh={refresh}>
      {lead ? <WatchHero key={lead.key} item={lead.item} paused={lead.paused} imdbId={imdbOf(lead.item)} top={account} /> : <ArrivalHero key={newest.key} arrival={newest} top={account} />}
      {needs}
      {rest.length > 0 && (
        <MediaRail
          title="Jump back in"
          items={rest}
          keyOf={(entry) => entry.key}
          render={(entry) => (entry.item ? <WatchCard item={entry.item} paused={entry.paused} imdbId={imdbOf(entry.item)} /> : <AlbumCard album={entry.album} />)}
        />
      )}
      {fresh.length > 0 && <MediaRail title="New in your library" items={fresh} keyOf={(arrival) => arrival.key} render={(arrival) => <ArrivalCard arrival={arrival} />} />}
      {failed && (
        <Callout tone="warning" title="Some of your library could not be loaded">
          {describeError(failed.error).note}
        </Callout>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  account: { position: 'absolute', right: space.lg },
  initials: { fontSize: 13, fontWeight: '600', letterSpacing: 0.2 },
})
