import { Stack, useRouter } from 'expo-router'

import { ApiError } from '@/api/client'
import { useSession } from '@/session/session'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { ErrorState } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SkeletonRows } from '@/ui/skeleton'
import { homeSections, homeView, isoDay, type Sections } from '@/features/home/home-model'
import { useHome } from '@/features/home/queries'
import { Attention, ComingUp, Downloading, ExploreHomeRail, HomeSpotlight, JellyfinRail, PartView, RecentRail, SectionState, YourRequests } from '@/features/home/sections'
import { WatchTonight } from '@/features/home/watch-tonight'

const shownTransfers = 5

// What Home shows depends on the account, so it waits for the session to learn it; a server that cannot be reached says so.
export function HomeScreen() {
  const { user, unreachable, can, recheck } = useSession()
  if (!user) {
    return <Screen onRefresh={async () => recheck()}>{unreachable ? <ErrorState error={new ApiError('network', '')} onRetry={recheck} /> : <SkeletonRows />}</Screen>
  }
  const sections = homeSections(can)
  if (!Object.values(sections).some(Boolean)) {
    return (
      <Screen>
        <EmptyState title="Nothing to show yet" note="Your role doesn’t include the library, downloads, or requests. Ask an administrator to add one." />
      </Screen>
    )
  }
  return <Home sections={sections} />
}

function Home({ sections }: { sections: Sections }) {
  const router = useRouter()
  const { can } = useSession()
  const today = isoDay(new Date())
  const home = useHome(sections, today)
  const view = homeView(sections, home, today, can('library.write'))

  if (view.nothing) {
    return (
      <Screen onRefresh={home.refresh}>
        <EmptyState
          title="Nothing here yet"
          note="What you watch, download, and ask for shows up here."
          action={sections.recent && <Button label="Explore" onPress={() => router.navigate(routes.explore)} />}
        />
      </Screen>
    )
  }

  return (
    <Screen onRefresh={home.refresh} bleedTop={view.spotlight !== null}>
      <Stack.Screen options={{ title: 'Home', headerLargeTitle: view.spotlight === null }} />
      {view.spotlight && <HomeSpotlight spotlight={view.spotlight} />}
      {view.continueWatching.length > 0 && <JellyfinRail title="Continue watching" items={view.continueWatching} resume />}
      {view.nextUp.length > 0 && <JellyfinRail title="Next up" items={view.nextUp} resume={false} />}
      {sections.recent && <WatchTonight movies={home.movies.data ?? []} series={home.series.data ?? []} />}

      {view.attention.length > 0 && <Attention items={view.attention} />}
      {view.alertsError ? (
        <Callout tone="warning" title="Alerts could not be loaded">
          {describeError(view.alertsError).note}
        </Callout>
      ) : null}

      <PartView title="Downloading now" part={view.transfers} onRetry={() => Promise.all([home.usenet.refetch(), home.torrents.refetch(), home.policy.refetch()])} quiet>
        {(rows) => <Downloading transfers={rows} shown={shownTransfers} />}
      </PartView>

      {view.explore ? (
        <ExploreHomeRail row={view.explore} />
      ) : view.exploreLoading || view.exploreError ? (
        <SectionState title="Explore" error={view.exploreError} onRetry={() => void home.explore.refetch()} posters />
      ) : null}

      <PartView title="Recently added" part={view.recent} onRetry={() => Promise.all([home.movies.refetch(), home.series.refetch()])} posters>
        {(cards) => <RecentRail cards={cards} />}
      </PartView>
      <PartView title="Coming up" part={view.comingUp} onRetry={home.comingUp.refetch} posters>
        {(rows) => <ComingUp rows={rows} />}
      </PartView>
      <PartView title="Your requests" part={view.requests} onRetry={home.requests.refetch}>
        {(requests) => <YourRequests requests={requests} />}
      </PartView>
    </Screen>
  )
}
