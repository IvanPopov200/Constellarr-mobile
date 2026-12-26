import { ApiError } from '@/api/client'
import { useSession } from '@/session/session'
import { EmptyState } from '@/ui/empty-state'
import { ErrorState } from '@/ui/query-view'
import { Screen } from '@/ui/screen'
import { SkeletonRows } from '@/ui/skeleton'
import { TabHeader } from '@/ui/tab-header'

// In place of a page the account may not see: a placeholder until the account is known, the way back to a server that cannot be
// reached, then what is missing. tab names a tab's own page, which draws its title.
export function NoAccess({ tab, title, note }: { tab?: string; title: string; note: string }) {
  const { user, unreachable, recheck } = useSession()
  return (
    <Screen top={tab ? 'none' : 'floating'} onRefresh={async () => recheck()}>
      {tab ? <TabHeader title={tab} /> : null}
      {user ? <EmptyState title={title} note={note} /> : unreachable ? <ErrorState error={new ApiError('network', '')} onRetry={recheck} /> : <SkeletonRows />}
    </Screen>
  )
}
