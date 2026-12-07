import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { PixelRatio, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native'

import { addTitle, findCard, getTitle, getTitleRows, requestTitle, type AddChoice, type ExploreCard, type TitleType } from '@/api/discovery'
import { latestRequestFor, listRequests } from '@/api/requests'
import { AddChoices, chosenPlaces, useAddOptions } from '@/features/explore/add-choices'
import { cardHref, Rail } from '@/features/explore/rail'
import { cardStatus, defaultChoice, describeAdd, requestState, titleAction } from '@/features/explore/state'
import { usePollInterval } from '@/session/live'
import { useApi, useSession } from '@/session/session'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { confirm } from '@/ui/confirm'
import { EmptyState } from '@/ui/empty-state'
import { artworkSource, Poster } from '@/ui/poster'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'

// The server has no TMDB-keyed lookup yet (Constellarr-backlog#31), so the page reads the title's card from whatever
// Explore answer brought the person here and follows it as those answers refresh; it keeps the last card it saw.
const cachedCard = (queries: QueryClient, type: TitleType, tmdbId: number) => findCard(queries.getQueriesData({ queryKey: ['explore'] }).map(([, data]) => data), type, tmdbId)

function useCachedCard(type: TitleType, tmdbId: number) {
  const queries = useQueryClient()
  const [card, setCard] = useState(() => cachedCard(queries, type, tmdbId))
  useEffect(() => queries.getQueryCache().subscribe(() => setCard((last) => cachedCard(queries, type, tmdbId) ?? last)), [queries, type, tmdbId])
  return card
}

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
    <Callout tone={state.tone === 'destructive' ? 'danger' : 'info'} title="Your request">
      <StatusLabel status={state} wrap />
      {state.detail ? <Text variant="label" tone="mutedForeground">{state.detail}</Text> : null}
    </Callout>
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

  const run = async (title: string, message: string, label: string, act: () => Promise<unknown>) => {
    setBusy(true)
    await confirm({ title, message, confirmLabel: label, destructive: false, action: act })
    setBusy(false)
  }

  if (action === 'library') return <Button label="Open in library" variant="outline" onPress={() => router.push(cardHref(card))} />
  if (action === 'add') {
    const { imdbId } = card
    if (!imdbId) return <Callout tone="warning" title="Not matched yet">The server is still matching this title to IMDb. Try again in a minute.</Callout>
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
        {card.mediaType === 'tv' && <Text variant="label" tone="mutedForeground">Requests cover the whole series for now.</Text>}
        <Button
          label="Request"
          busy={busy}
          onPress={() =>
            run(`Request ${card.title}?`, `An administrator will be asked to add ${what} to the library. You can follow it here.`, 'Request', async () => {
              const updated = await requestTitle(client, card.mediaType, card.tmdbId)
              queries.setQueryData(['explore', 'picked', card.mediaType, card.tmdbId], updated)
              queries.invalidateQueries({ queryKey: ['requests'] })
            })
          }
        />
      </View>
    )
  }
  return null
}

function TitlePage({ card }: { card: ExploreCard }) {
  const client = useApi()
  const view = useQuery({
    queryKey: ['explore', 'title', card.mediaType, card.imdbId],
    queryFn: ({ signal }) => getTitle(client, card.mediaType, card.imdbId!, signal),
    enabled: !!card.imdbId,
  })
  const related = useQuery({ queryKey: ['explore', 'related', card.mediaType, card.tmdbId], queryFn: ({ signal }) => getTitleRows(client, card.mediaType, card.tmdbId, signal) })
  const status = cardStatus(card)
  const meta = [card.year, card.mediaType === 'movie' ? 'Movie' : 'Series', card.rating > 0 && `★ ${card.rating.toFixed(1)}`, view.data?.studio].filter(Boolean).join(' · ')
  const people = view.data?.people ?? []
  return (
    <Screen onRefresh={() => Promise.all([view.refetch(), related.refetch()])}>
      <Stack.Screen options={{ title: card.title, headerLargeTitle: false }} />
      <Backdrop src={view.data?.backdrop || card.backdrop} />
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
      {view.data?.tagline ? (
        <Text tone="mutedForeground" style={styles.tagline}>
          {view.data.tagline}
        </Text>
      ) : null}
      {card.overview ? <Text>{card.overview}</Text> : null}
      {people.length > 0 && (
        <View style={styles.section}>
          <SectionHeader title="Cast and crew" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.people}>
            {people.map((person) => (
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
      {related.data?.map((row) => (
        <Rail key={row.id} row={row} />
      ))}
    </Screen>
  )
}

export function ExploreTitleScreen() {
  const params = useLocalSearchParams<{ type: string; tmdbId: string }>()
  const type: TitleType = params.type === 'tv' ? 'tv' : 'movie'
  const card = useCachedCard(type, Number(params.tmdbId))
  const router = useRouter()
  if (!card) {
    return (
      <Screen>
        <Stack.Screen options={{ title: '' }} />
        <EmptyState title="Open this title from Explore" note="This phone can show a title page only for titles it has seen in Explore or search." action={<Button label="Go to Explore" variant="outline" onPress={() => router.replace(routes.explore)} />} />
      </Screen>
    )
  }
  return <TitlePage card={card} />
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
  person: { width: 72, gap: 2 },
})
