import { ApiError } from '@/api/client'
import { useSession } from '@/session/session'
import { EmptyState } from '@/ui/empty-state'
import { ErrorState } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { SkeletonPosters } from '@/ui/skeleton'

// Explore and its title pages read through library.read, so nothing is shown or fetched, cached or not, until the account is
// known to have it.
export function useExploreAllowed() {
  return useSession().can('library.read')
}

// While the account is unknown Explore waits for it, or says the server cannot be reached; once known, it lacks library.read.
export function ExploreAccess() {
  const { user, unreachable, recheck } = useSession()
  return (
    <Screen onRefresh={async () => recheck()}>
      {user ? (
        <EmptyState title="You don’t have access to Explore" note="Ask an administrator to add library access to your role." />
      ) : unreachable ? (
        <ErrorState error={new ApiError('network', '')} onRetry={recheck} />
      ) : (
        <SkeletonPosters count={6} />
      )}
    </Screen>
  )
}
