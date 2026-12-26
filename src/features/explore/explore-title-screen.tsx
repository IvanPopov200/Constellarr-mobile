import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { type ReactNode } from 'react'
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native'

import { getTitle, getTitleRows, type TitlePerson, type TitleType, type TitleView } from '@/api/discovery'
import { ExploreAccess, useExploreAllowed } from '@/features/explore/access'
import { RequestButton } from '@/features/explore/request-button'
import { cardHref, Rail } from '@/features/explore/rail'
import { cardStatus, notSetUp } from '@/features/explore/state'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { formatDuration } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { artworkSource } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { seasonScope } from '@/ui/request-status'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonPosters } from '@/ui/skeleton'
import { Text } from '@/ui/text'
import { Plot, TitleHero } from '@/ui/title-hero'

// A section TMDB fills after the card: a placeholder while it loads, its failure with a retry, nothing when it is empty.
function Extra<T>({ query, title, children }: { query: UseQueryResult<T>; title: string; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data)
  return (
    <View style={styles.section}>
      <SectionHeader title={title} />
      {query.isError ? <Callout tone="warning" title={`${title} did not load`} action={<Button label="Try again" variant="outline" busy={query.isFetching} onPress={() => query.refetch()} />} /> : <SkeletonPosters count={4} />}
    </View>
  )
}

function PersonTile({ person }: { person: TitlePerson }) {
  const { authorized } = useApi()
  const photo = artworkSource(authorized, person.photo, 160)
  return (
    <View style={styles.person}>
      {photo ? (
        <View style={styles.avatarRing}>
          <Image source={photo} style={styles.avatarImage} contentFit="cover" transition={200} />
        </View>
      ) : (
        <Avatar name={person.name} size={76} />
      )}
      <Text variant="label" numberOfLines={1} style={styles.personName}>
        {person.name}
      </Text>
      <Text variant="caption" tone="faintForeground" numberOfLines={1} style={styles.personRole}>
        {person.role}
      </Text>
    </View>
  )
}

function TitlePage({ view, refetch }: { view: TitleView; refetch: () => Promise<unknown> }) {
  const client = useApi()
  const { card } = view
  const { can } = useSession()
  const router = useRouter()
  const related = useQuery({ queryKey: ['explore', 'related', card.mediaType, card.tmdbId], queryFn: ({ signal }) => getTitleRows(client, card.mediaType, card.tmdbId, signal) })
  const runtime = view.metadata?.runtime ?? 0
  const trailers = view.trailers.slice(0, 6)

  return (
    <Screen top="floating" bleedTop onRefresh={() => Promise.all([refetch(), related.refetch()])}>
      <Stack.Screen options={{ title: card.title }} />
      <TitleHero
        backdrop={view.backdrop || card.backdrop}
        poster={card.poster}
        kind={card.mediaType}
        title={card.title}
        facts={[card.year ? String(card.year) : null, runtime > 0 ? formatDuration(runtime * 60) : card.mediaType === 'movie' ? 'Movie' : 'Series', card.genres?.[0], view.studio]}
        rating={card.rating}
        status={cardStatus(card)}
        progress={card.libraryStatus === 'downloading' ? card.progress : undefined}
      />
      {card.libraryId && <Button label="Open in library" pill onPress={() => router.push(cardHref(card))} />}
      {card.requestId && can('requests.read') && (
        <List>
          <ListRow title="Your request" subtitle={[card.mediaType === 'tv' && seasonScope(card.requestSeasons), card.requestNote].filter(Boolean).join(' · ') || undefined} href={routes.request(card.requestId)} chevron wrap />
        </List>
      )}
      {card.imdbId ? (
        <RequestButton card={card} seasons={view.seasons} pill />
      ) : !card.libraryId && can('requests.write') ? (
        <Callout tone="warning" title="No IMDb match">
          This title can be requested once TMDB lists its IMDb ID.
        </Callout>
      ) : null}
      {view.tagline || card.overview ? (
        <View style={styles.story}>
          {view.tagline ? <Text style={styles.tagline}>{view.tagline}</Text> : null}
          <Plot text={card.overview} />
        </View>
      ) : null}

      {trailers.length > 0 && (
        <View style={styles.section}>
          <SectionHeader title="Trailers" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.rail}>
            {trailers.map((video) => (
              <Pressable
                key={video.key}
                accessibilityRole="link"
                accessibilityLabel={`Watch ${video.name}`}
                onPress={() => Linking.openURL(`https://www.youtube.com/watch?v=${encodeURIComponent(video.key)}`)}
                style={({ pressed }) => [styles.trailer, pressed && styles.pressed]}>
                <View style={styles.trailerThumb}>
                  <Image source={{ uri: `https://i.ytimg.com/vi/${encodeURIComponent(video.key)}/mqdefault.jpg` }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} />
                  <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.trailerScrim]} />
                  <View style={styles.trailerPlay}>
                    <Icon ios="play.fill" android="play_arrow" size={16} tone="foreground" />
                  </View>
                </View>
                <Text variant="label" numberOfLines={1} style={styles.trailerName}>
                  {video.name}
                </Text>
                <Text variant="caption" tone="faintForeground" numberOfLines={1}>
                  {video.type}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {view.people.length > 0 && (
        <View style={styles.section}>
          <SectionHeader title="Cast and crew" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.rail}>
            {view.people.map((person) => (
              <PersonTile key={`${person.id}-${person.role}`} person={person} />
            ))}
          </ScrollView>
        </View>
      )}

      <Extra query={related} title="Related titles">
        {(rows) => rows.map((row) => <Rail key={row.id} row={row} />)}
      </Extra>
    </Screen>
  )
}

// The card comes from the server's TMDB-keyed lookup, so a cold link opens and library and request state are current.
export function ExploreTitleScreen() {
  const params = useLocalSearchParams<{ type: string; tmdbId: string }>()
  const type: TitleType = params.type === 'tv' ? 'tv' : 'movie'
  const id = /^tt\d+$/.test(params.tmdbId) ? { imdb: params.tmdbId } : { tmdb: Number(params.tmdbId) }
  const client = useApi()
  const allowed = useExploreAllowed()
  const view = useQuery({ queryKey: ['explore', 'title', type, id.imdb ?? id.tmdb], queryFn: ({ signal }) => getTitle(client, type, id, signal), enabled: allowed, refetchInterval: usePollInterval(30_000) })
  const reason = view.data === undefined && notSetUp(view.error)
  // Not rendering the page also drops its related titles and pull to refresh, which would fetch even while disabled.
  if (!allowed)
    return (
      <>
        <Stack.Screen options={{ title: '' }} />
        <ExploreAccess />
      </>
    )
  if (view.data) return <TitlePage view={view.data} refetch={view.refetch} />
  return (
    <Screen top="floating" onRefresh={view.refetch}>
      <Stack.Screen options={{ title: '' }} />
      {reason ? <EmptyState title="Explore is not set up yet" note={reason} /> : <QueryView query={view}>{() => null}</QueryView>}
    </Screen>
  )
}

const styles = StyleSheet.create({
  story: { gap: space.sm },
  tagline: { fontStyle: 'italic', color: 'rgba(245,245,247,0.78)' },
  section: { gap: space.md },
  bleed: { marginHorizontal: -space.lg },
  rail: { paddingHorizontal: space.lg, gap: space.md },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
  trailer: { width: 232, gap: space.xs },
  trailerThumb: {
    width: 232,
    height: 130,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.raised,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  trailerScrim: { backgroundColor: 'rgba(10,10,11,0.28)' },
  trailerPlay: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(10,10,11,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trailerName: { fontWeight: '600', marginTop: 2 },
  person: { width: 82, alignItems: 'center', gap: 3 },
  avatarRing: {
    width: 76,
    height: 76,
    borderRadius: 38,
    overflow: 'hidden',
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  avatarImage: { width: '100%', height: '100%' },
  personName: { fontWeight: '600', textAlign: 'center', marginTop: 2 },
  personRole: { textAlign: 'center' },
})
