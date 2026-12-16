import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { type ReactNode } from 'react'
import { Linking, PixelRatio, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native'

import { getTitle, getTitleRows, type TitlePerson, type TitleType, type TitleView } from '@/api/discovery'
import { ExploreAccess, useExploreAllowed } from '@/features/explore/access'
import { RequestButton } from '@/features/explore/request-button'
import { cardHref, Rail } from '@/features/explore/rail'
import { cardStatus, notSetUp, seasonScope } from '@/features/explore/state'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { BackdropArtwork, RatingBadge, StatusBadge, TagPill } from '@/ui/cinematic'
import { EmptyState } from '@/ui/empty-state'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { artworkSource } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonPosters } from '@/ui/skeleton'
import { Text } from '@/ui/text'

// A section TMDB fills after the card: a placeholder while it loads, its failure with a retry, nothing when it is empty.
function Extra<T>({ query, title, children }: { query: UseQueryResult<T>; title: string; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data)
  return (
    <View style={styles.section}>
      <SectionHeader title={title} />
      {query.isError ? (
        <Callout tone="warning" title={`${title} did not load`} action={<Button label="Try again" variant="outline" busy={query.isFetching} onPress={() => query.refetch()} />} />
      ) : (
        <SkeletonPosters count={4} />
      )}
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
  const { width } = useWindowDimensions()
  const { card } = view
  const { can } = useSession()
  const router = useRouter()
  const related = useQuery({ queryKey: ['explore', 'related', card.mediaType, card.tmdbId], queryFn: ({ signal }) => getTitleRows(client, card.mediaType, card.tmdbId, signal) })
  const status = cardStatus(card)
  const logoSource = artworkSource(client.authorized, view.logo, 240 * PixelRatio.get())
  const heroHeight = Math.min(400, Math.max(320, Math.round(width * 0.85)))
  const facts = [card.year ? String(card.year) : null, card.mediaType === 'movie' ? 'Movie' : 'Series', view.metadata?.runtime ? `${view.metadata.runtime} min` : null, view.studio || null].filter(Boolean).join(' · ')
  const trailers = view.trailers.slice(0, 6)
  const keywords = [...new Set([...(card.genres ?? []), ...view.keywords])].slice(0, 8)

  return (
    <Screen onRefresh={() => Promise.all([refetch(), related.refetch()])} bleedTop>
      <Stack.Screen options={{ title: card.title, headerLargeTitle: false }} />
      <View style={[styles.hero, { minHeight: heroHeight }]}>
        <BackdropArtwork backdrop={view.backdrop || card.backdrop} poster={card.poster} width={width} />
        <View style={styles.heroContent}>
          <View style={styles.heroBadges}>
            {status ? <StatusBadge status={status} /> : null}
            <RatingBadge rating={card.rating} />
          </View>
          {logoSource ? (
            <Image source={logoSource} style={styles.logo} contentFit="contain" contentPosition="left bottom" accessibilityLabel={card.title} />
          ) : (
            <Text variant="heroTitle" numberOfLines={3} accessibilityRole="header" style={styles.titleShadow}>
              {card.title}
            </Text>
          )}
          {facts ? (
            <Text variant="label" tone="mutedForeground" style={styles.figures}>
              {facts}
            </Text>
          ) : null}
          {view.tagline ? (
            <Text variant="label" style={styles.tagline}>
              {view.tagline}
            </Text>
          ) : null}
        </View>
      </View>

      {card.libraryId && <Button label="Open in library" variant="outline" onPress={() => router.push(cardHref(card))} />}
      {card.requestId && can('requests.read') && (
        <List>
          <ListRow title="Your request" subtitle={[card.mediaType === 'tv' && seasonScope(card.requestSeasons), card.requestNote].filter(Boolean).join(' · ') || undefined} href={routes.request(card.requestId)} chevron wrap />
        </List>
      )}
      {card.imdbId ? <RequestButton card={card} seasons={view.seasons} /> : !card.libraryId && can('requests.write') ? (
        <Callout tone="warning" title="No IMDb match">This title can be requested once TMDB lists its IMDb ID.</Callout>
      ) : null}

      {card.overview ? <Text style={styles.overview}>{card.overview}</Text> : null}

      {keywords.length > 0 && (
        <View style={styles.tags}>
          {keywords.map((keyword) => (
            <TagPill key={keyword} label={keyword} />
          ))}
        </View>
      )}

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
        <Stack.Screen options={{ title: '', headerLargeTitle: false }} />
        <ExploreAccess />
      </>
    )
  if (view.data) return <TitlePage view={view.data} refetch={view.refetch} />
  return (
    <Screen onRefresh={view.refetch}>
      <Stack.Screen options={{ title: '', headerLargeTitle: false }} />
      {reason ? <EmptyState title="Explore is not set up yet" note={reason} /> : <QueryView query={view}>{() => null}</QueryView>}
    </Screen>
  )
}

const styles = StyleSheet.create({
  hero: {
    marginHorizontal: -space.lg,
    justifyContent: 'flex-end',
    overflow: 'hidden',
    backgroundColor: colors.card,
  },
  heroContent: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.xs + 2, zIndex: 2 },
  heroBadges: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  logo: { width: 240, height: 72 },
  titleShadow: {
    textShadowColor: 'rgba(0,0,0,0.7)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 10,
  },
  figures: { fontVariant: ['tabular-nums'] },
  tagline: { fontStyle: 'italic', color: 'rgba(245,245,247,0.78)' },
  overview: { color: 'rgba(245,245,247,0.88)', lineHeight: 23 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs + 2 },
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
