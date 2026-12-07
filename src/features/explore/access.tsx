import { useSession } from '@/session/session'
import { EmptyState } from '@/ui/empty-state'
import { Screen } from '@/ui/screen'

// Explore and its title pages read through library.read. While the account is unknown they load and the server answers 403
// if it must; once the account lacks it, nothing is shown or fetched, cached or not.
export function useExploreAllowed() {
  const { user, can } = useSession()
  return !user || can('library.read')
}

export function ExploreNotAllowed() {
  return (
    <Screen>
      <EmptyState title="You don’t have access to Explore" note="Ask an administrator to add library access to your role." />
    </Screen>
  )
}
