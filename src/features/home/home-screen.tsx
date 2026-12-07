import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useEffect } from 'react'

import { me } from '@/api/auth'
import { useApi, useSession } from '@/session/session'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { EmptyState } from '@/ui/empty-state'
import { describeError } from '@/ui/errors'
import { QueryView } from '@/ui/query-view'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SkeletonRows } from '@/ui/skeleton'
import { activeTransfers, attentionItems, comingUp, homeSections, isoDay, myRequests, recentlyAdded, type Sections } from '@/features/home/home-model'
import { useHome } from '@/features/home/queries'
import { Attention, ComingUp, Downloading, JellyfinRail, RecentRail, SectionState, YourRequests } from '@/features/home/sections'

const shownTransfers = 5

export function HomeScreen() {
  const { user, can } = useSession()
  if (!user) return <Account />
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

// What Home shows depends on the account, so it waits for the server to name it; a server that cannot be reached says so.
function Account() {
  const client = useApi()
  const { recheck } = useSession()
  const account = useQuery({ queryKey: ['auth', 'me'], queryFn: ({ signal }) => me(client, signal) })
  useEffect(() => {
    if (account.data) recheck()
  }, [account.data, recheck])
  return (
    <Screen onRefresh={account.refetch}>
      <QueryView query={account}>{() => <SkeletonRows />}</QueryView>
    </Screen>
  )
}

function Home({ sections }: { sections: Sections }) {
  const router = useRouter()
  const today = isoDay(new Date())
  const home = useHome(sections, today)
  const { jellyfin, alerts, usenet, torrents, policy, movies, series, requests } = home
  const effective = policy.data?.effective

  const rows = jellyfin.data
  const attention = attentionItems({ alerts: alerts.data, jobs: usenet.data, torrents: torrents.data, diskHold: effective?.held ? effective.reason : undefined })
  const transfers = activeTransfers(usenet.data, torrents.data, effective?.paused)
  const transferFailure = (!usenet.data && usenet.error) || (!torrents.data && torrents.error)
  const recent = movies.data && series.data ? recentlyAdded(movies.data, series.data) : undefined
  const recentFailure = (!movies.data && movies.error) || (!series.data && series.error)
  const upcoming = home.comingUp.data ? comingUp(home.comingUp.data.entries, today) : undefined
  const mine = requests.data ? myRequests(requests.data.requests) : undefined

  // Only once every section has answered can Home say there is nothing at all; the Jellyfin rows hide when they fail.
  const answered = [jellyfin, alerts, usenet, torrents, movies, series, home.comingUp, requests].every((query) => !query.isEnabled || !query.isPending)
  const failed = [alerts, usenet, torrents, movies, series, home.comingUp, requests].some((query) => query.isError)
  const nothing =
    answered &&
    !failed &&
    [rows?.continueWatching, rows?.nextUp, attention, transfers, recent, upcoming, mine].every((list) => !list?.length)

  if (nothing) {
    return (
      <Screen onRefresh={home.refresh}>
        <EmptyState
          title="Nothing here yet"
          note="What you watch, download, and ask for shows up here."
          action={(sections.recent || sections.requests) && <Button label="Explore" variant="outline" onPress={() => router.push(routes.explore)} />}
        />
      </Screen>
    )
  }

  return (
    <Screen onRefresh={home.refresh}>
      {rows && rows.continueWatching.length > 0 && <JellyfinRail title="Continue watching" items={rows.continueWatching} resume />}
      {rows && rows.nextUp.length > 0 && <JellyfinRail title="Next up" items={rows.nextUp} resume={false} />}

      {attention.length > 0 && <Attention items={attention} />}
      {sections.alerts && !alerts.data && alerts.isError && (
        <Callout tone="warning" title="Alerts could not be loaded">
          {describeError(alerts.error).note}
        </Callout>
      )}

      {sections.downloads &&
        (transferFailure ? (
          <SectionState title="Downloading now" error={transferFailure} onRetry={() => Promise.all([usenet.refetch(), torrents.refetch()])} />
        ) : (
          transfers.length > 0 && <Downloading transfers={transfers} shown={shownTransfers} />
        ))}

      {sections.recent &&
        (recent ? recent.length > 0 && <RecentRail cards={recent} /> : <SectionState title="Recently added" error={recentFailure} onRetry={() => Promise.all([movies.refetch(), series.refetch()])} posters />)}

      {sections.comingUp &&
        (upcoming ? upcoming.length > 0 && <ComingUp rows={upcoming} /> : <SectionState title="Coming up" error={home.comingUp.error} onRetry={home.comingUp.refetch} />)}

      {sections.requests && (mine ? mine.length > 0 && <YourRequests requests={mine} /> : <SectionState title="Your requests" error={requests.error} onRetry={requests.refetch} />)}
    </Screen>
  )
}
