import { useSession } from '@/session/session'
import { NoAccess } from '@/ui/access'

// Explore and its title pages read through library.read, so nothing is shown or fetched, cached or not, until the account is
// known to have it.
export function useExploreAllowed() {
  return useSession().can('library.read')
}

export const ExploreAccess = ({ tab }: { tab?: string }) => <NoAccess tab={tab} title="You don’t have access to Explore" note="Ask an administrator to add library access to your role." />
