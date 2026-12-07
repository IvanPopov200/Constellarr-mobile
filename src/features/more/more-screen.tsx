import { useSession } from '@/session/session'
import { Button } from '@/ui/button'
import { List, ListRow } from '@/ui/list'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'

// Everything beyond the four main tabs, as in the web app's phone "More" sheet; subtitles and system status come later.
export function MoreScreen() {
  const { user, connection, can, disconnect } = useSession()
  const explore = can('library.read')
  const requests = can('requests.read')
  return (
    <Screen>
      {(explore || requests) && (
        <List>
          {explore && <ListRow title="Explore" href={routes.explore} chevron />}
          {requests && <ListRow title="Requests" href={routes.requests} chevron />}
        </List>
      )}
      <List>
        <ListRow title={user?.name ?? 'Signed in'} subtitle={connection?.serverURL} />
      </List>
      <Button label="Disconnect" variant="outline" onPress={disconnect} />
    </Screen>
  )
}
