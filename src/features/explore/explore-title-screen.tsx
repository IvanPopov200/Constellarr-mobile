import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Linking, PixelRatio, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native'

import { addTitle, getTitle, getTitleRows, requestTitle, type AddChoice, type ExploreCard, type TitlePerson, type TitleType, type TitleView } from '@/api/discovery'
import { latestRequestFor, listRequests } from '@/api/requests'
import { ExploreAccess, useExploreAllowed } from '@/features/explore/access'
import { AddChoices, chosenPlaces, useAddOptions } from '@/features/explore/add-choices'
import { cardHref, Rail } from '@/features/explore/rail'
import { cardStatus, defaultChoice, describeAdd, notSetUp, requestState, titleAction } from '@/features/explore/state'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { BackdropArtwork, RatingBadge, StatusBadge, TagPill } from '@/ui/cinematic'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { artworkSource } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonPosters } from '@/ui/skeleton'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

// The caller's own request for this title, whatever its state, so a declined one shows its reason.
function RequestNote({ card }: { card: ExploreCard }) {
  const client = useApi()
  const { user, can } = useSession()
  const requests = useQuery({
    queryKey: ['requests', 'title', card.mediaType, card.imdbId],
    queryFn: ({ signal }) => listRequests(client, { type: card.mediaType, q: card.imdbId }, signal),
    enabled: can('requests.read') && !!card.imdbId,
    refetchInterval: usePollInterval(30_000),
  })
  const request = requests.data && latestRequestFor(requests.data.requests, user?.id, card.mediaType, card.imdbId)
  if (!request) return null
  const state = requestState(request, false)
  return (
    <List>
      <ListRow
        title="Your request"
        subtitle={
          <View style={styles.note}>
            <StatusLabel status={state} wrap />
            {state.detail ? (
              <Text variant="label" tone="mutedForeground">
                {state.detail}
              </Text>
            ) : null}
          </View>
        }
        href={routes.request(request.id)}
        chevron
        wrap
      />
    </List>
  )
}

function Actions({ card }: { card: ExploreCard }) {
  const client = useApi()
  const queries = useQueryClient()
  const router = useRouter()
  const { can } = useSession()
  const action = titleAction(card, can)
  const options = useAddOptions(card.mediaType)
  const [choice, setChoice] = useState<AddChoice>(() => defaultChoice(card.mediaType))
  const [showOptions, setShowOptions] = useState(false)
  const [busy, setBusy] = useState(false)
  // Writes go through the mutation cache, so a 401 or 403 makes the session check the account again.
  const write = useMutation({ mutationFn: (act: () => Promise<unknown>) => act() }).mutateAsync

  const run = async (title: string, message: string, label: string, act: () => Promise<unknown>) => {
    setBusy(true)
    await confirm({ title, message, confirmLabel: label, destructive: false, action: () => write(act) })
    setBusy(false)
  }

  if (action === 'library') {
    return (
      <Button
        label="Open in library"
        icon={<Icon ios="play.fill" android="play_arrow" size={14} tone="primaryForeground" />}
        onPress={() => router.push(cardHref(card))}
      />
    )
  }
  if (action === 'add') {
    const { imdbId } = card
    if (!imdbId)
      return (
        <Callout tone="warning" title="No IMDb match">
          TMDB has no IMDb ID for this title yet, so the library cannot add it.
        </Callout>
      )
    const places = chosenPlaces(choice, options)
    const add = (search: boolean) => {
      const chosen = { ...choice, search }
      return run(`Add ${card.title}?`, describeAdd(card.title, chosen, places), search ? 'Add and search' : 'Add', async () => {
        const id = await addTitle(client, { ...card, imdbId }, chosen)
        queries.invalidateQueries({ queryKey: [card.mediaType === 'movie' ? 'movies' : 'tv'] })
        queries.invalidateQueries({ queryKey: ['explore'] })
        router.replace(card.mediaType === 'movie' ? routes.movie(id) : routes.series(id))
      })
    }
    // A series has no add-without-search yet (Constellarr-backlog#32): monitoring it is what starts the search.
    const searches = choice.mediaType === 'movie' || choice.monitor !== 'none'
    const summary = [
      choice.mediaType === 'movie' ? (choice.monitored ? 'Monitored' : 'Not monitored') : choice.monitor === 'all' ? 'All episodes' : choice.monitor === 'future' ? 'Future episodes' : 'Not monitored',
      places.profile,
      places.root,
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <View style={styles.actions}>
        <Button
          label={searches ? 'Add and search' : 'Add'}
          icon={<Icon ios="plus" android="add" size={16} tone="primaryForeground" />}
          busy={busy}
          onPress={() => add(searches)}
        />
        {choice.mediaType === 'movie' && <Button label="Add without searching" variant="outline" disabled={busy} onPress={() => add(false)} />}
        <List>
          <ListRow
            title="Add options"
            subtitle={summary}
            onPress={() => setShowOptions((open) => !open)}
            trailing={<Icon ios={showOptions ? 'chevron.up' : 'chevron.down'} android={showOptions ? 'expand_less' : 'expand_more'} size={14} tone="mutedForeground" />}
          />
        </List>
        {showOptions && <AddChoices choice={choice} onChange={setChoice} options={options} />}
      </View>
    )
  }
  if (action === 'request') {
    const what = card.mediaType === 'tv' ? `${card.title}, every season,` : card.title
    return (
      <View style={styles.actions}>
        <Button
          label="Request title"
          icon={<Icon ios="plus" android="add" size={16} tone="primaryForeground" />}
          busy={busy}
          onPress={() =>
            run(`Request ${card.title}?`, `An administrator will be asked to add ${what} to the library. You can follow it here.`, 'Request', async () => {
              await requestTitle(client, card.mediaType, card.tmdbId)
              await Promise.all([queries.invalidateQueries({ queryKey: ['explore'] }), queries.invalidateQueries({ queryKey: ['requests'] })])
            })
          }
        />
        {card.mediaType === 'tv' && (
          <Text variant="label" tone="mutedForeground">
            Requests cover the whole series for now.
          </Text>
        )}
      </View>
    )
  }
  return null
}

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
  const related = useQuery({ queryKey: ['explore', 'related', card.mediaType, card.tmdbId], queryFn: ({ signal }) => getTitleRows(client, card.mediaType, card.tmdbId, signal) })
  const status = cardStatus(card)
  const logoSource = artworkSource(client.authorized, view.logo, 240 * PixelRatio.get())
  const heroHeight = Math.min(400, Math.max(320, Math.round(width * 0.85)))
  const facts = [card.year ? String(card.year) : null, card.mediaType === 'movie' ? 'Movie' : 'Series', view.studio || null].filter(Boolean).join(' · ')
  const trailers = view.trailers.slice(0, 6)
  const keywords = view.keywords.slice(0, 8)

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

      <RequestNote card={card} />
      <Actions card={card} />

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
  const tmdbId = Number(params.tmdbId)
  const client = useApi()
  const allowed = useExploreAllowed()
  const view = useQuery({ queryKey: ['explore', 'title', type, tmdbId], queryFn: ({ signal }) => getTitle(client, type, { tmdb: tmdbId }, signal), enabled: allowed })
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
  actions: { gap: space.md },
  overview: { color: 'rgba(245,245,247,0.88)', lineHeight: 23 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs + 2 },
  section: { gap: space.md },
  bleed: { marginHorizontal: -space.lg },
  rail: { paddingHorizontal: space.lg, gap: space.md },
  note: { gap: 2 },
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
