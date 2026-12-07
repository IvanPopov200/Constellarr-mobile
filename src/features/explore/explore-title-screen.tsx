import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { PixelRatio, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native'

import { addTitle, getTitle, getTitleRows, requestTitle, type AddChoice, type ExploreCard, type TitleType, type TitleView } from '@/api/discovery'
import { latestRequestFor, listRequests } from '@/api/requests'
import { ExploreNotAllowed, useExploreAllowed } from '@/features/explore/access'
import { AddChoices, chosenPlaces, useAddOptions } from '@/features/explore/add-choices'
import { cardHref, Rail } from '@/features/explore/rail'
import { cardStatus, defaultChoice, describeAdd, notSetUp, requestState, titleAction } from '@/features/explore/state'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { List, ListRow } from '@/ui/list'
import { artworkSource, Poster } from '@/ui/poster'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { SkeletonPosters } from '@/ui/skeleton'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

function Backdrop({ src }: { src: string }) {
  const { authorized } = useApi()
  const width = useWindowDimensions().width - space.lg * 2
  const source = artworkSource(authorized, src, width * PixelRatio.get())
  if (!source) return null
  return <Image source={source} style={[styles.backdrop, { height: Math.round((width * 9) / 16) }]} contentFit="cover" transition={200} accessibilityIgnoresInvertColors />
}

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
  const [busy, setBusy] = useState(false)
  // Writes go through the mutation cache, so a 401 or 403 makes the session check the account again.
  const write = useMutation({ mutationFn: (act: () => Promise<unknown>) => act() }).mutateAsync

  const run = async (title: string, message: string, label: string, act: () => Promise<unknown>) => {
    setBusy(true)
    await confirm({ title, message, confirmLabel: label, destructive: false, action: () => write(act) })
    setBusy(false)
  }

  if (action === 'library') return <Button label="Open in library" variant="outline" onPress={() => router.push(cardHref(card))} />
  if (action === 'add') {
    const { imdbId } = card
    if (!imdbId)
      return (
        <Callout tone="warning" title="No IMDb match">
          TMDB has no IMDb ID for this title yet, so the library cannot add it.
        </Callout>
      )
    const add = (search: boolean) => {
      const chosen = { ...choice, search }
      return run(`Add ${card.title}?`, describeAdd(card.title, chosen, chosenPlaces(chosen, options)), search ? 'Add and search' : 'Add', async () => {
        const id = await addTitle(client, { ...card, imdbId }, chosen)
        queries.invalidateQueries({ queryKey: [card.mediaType === 'movie' ? 'movies' : 'tv'] })
        queries.invalidateQueries({ queryKey: ['explore'] })
        router.replace(card.mediaType === 'movie' ? routes.movie(id) : routes.series(id))
      })
    }
    // A series has no add-without-search yet (Constellarr-backlog#32): monitoring it is what starts the search.
    const searches = choice.mediaType === 'movie' || choice.monitor !== 'none'
    return (
      <View style={styles.actions}>
        <AddChoices choice={choice} onChange={setChoice} options={options} />
        <Button label={searches ? 'Add and search' : 'Add'} busy={busy} onPress={() => add(searches)} />
        {choice.mediaType === 'movie' && <Button label="Add" variant="outline" disabled={busy} onPress={() => add(false)} />}
      </View>
    )
  }
  if (action === 'request') {
    const what = card.mediaType === 'tv' ? `${card.title}, every season,` : card.title
    return (
      <View style={styles.actions}>
        {card.mediaType === 'tv' && (
          <Text variant="label" tone="mutedForeground">
            Requests cover the whole series for now.
          </Text>
        )}
        <Button
          label="Request"
          busy={busy}
          onPress={() =>
            run(`Request ${card.title}?`, `An administrator will be asked to add ${what} to the library. You can follow it here.`, 'Request', async () => {
              await requestTitle(client, card.mediaType, card.tmdbId)
              await Promise.all([queries.invalidateQueries({ queryKey: ['explore'] }), queries.invalidateQueries({ queryKey: ['requests'] })])
            })
          }
        />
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

function TitlePage({ view, refetch }: { view: TitleView; refetch: () => Promise<unknown> }) {
  const client = useApi()
  const { card } = view
  const related = useQuery({ queryKey: ['explore', 'related', card.mediaType, card.tmdbId], queryFn: ({ signal }) => getTitleRows(client, card.mediaType, card.tmdbId, signal) })
  const status = cardStatus(card)
  const meta = [card.year, card.mediaType === 'movie' ? 'Movie' : 'Series', card.rating > 0 && `★ ${card.rating.toFixed(1)}`, view.studio].filter(Boolean).join(' · ')
  return (
    <Screen onRefresh={() => Promise.all([refetch(), related.refetch()])}>
      <Stack.Screen options={{ title: card.title, headerLargeTitle: false }} />
      <Backdrop src={view.backdrop || card.backdrop} />
      <View style={styles.heading}>
        <Poster src={card.poster} title={card.title} kind={card.mediaType} width={96} />
        <View style={styles.headingText}>
          <Text variant="mediaTitle" numberOfLines={3}>
            {card.title}
          </Text>
          <Text variant="label" tone="mutedForeground">
            {meta}
          </Text>
          {status && <StatusLabel status={status} />}
        </View>
      </View>
      <RequestNote card={card} />
      <Actions card={card} />
      {view.tagline ? (
        <Text tone="mutedForeground" style={styles.tagline}>
          {view.tagline}
        </Text>
      ) : null}
      {card.overview ? <Text>{card.overview}</Text> : null}
      {view.people.length > 0 && (
        <View style={styles.section}>
          <SectionHeader title="Cast and crew" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.people}>
            {view.people.map((person) => (
              <View key={`${person.id}-${person.role}`} style={styles.person}>
                <Poster src={person.photo} title={person.name} width={72} square />
                <Text variant="label" numberOfLines={1}>
                  {person.name}
                </Text>
                <Text variant="label" tone="faintForeground" numberOfLines={1}>
                  {person.role}
                </Text>
              </View>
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
        <ExploreNotAllowed />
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
  backdrop: { width: '100%', borderRadius: radius.lg, backgroundColor: colors.raised },
  heading: { flexDirection: 'row', gap: space.lg, alignItems: 'flex-end' },
  headingText: { flex: 1, gap: space.xs },
  actions: { gap: space.md },
  tagline: { fontStyle: 'italic' },
  section: { gap: space.sm },
  bleed: { marginHorizontal: -space.lg },
  people: { paddingHorizontal: space.lg, gap: space.md },
  note: { gap: 2 },
  person: { width: 72, gap: 2 },
})
