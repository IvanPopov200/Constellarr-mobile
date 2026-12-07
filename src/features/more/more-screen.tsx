import Constants from 'expo-constants'
import { Alert } from 'react-native'

import { useSession } from '@/session/session'
import { Button } from '@/ui/button'
import { confirm } from '@/ui/confirm'
import { List, ListRow } from '@/ui/list'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { Text } from '@/ui/text'

// Explore, Requests for those who approve them, the account, and signing out; administration stays in the web app.
export function MoreScreen() {
  const { user, unreachable, connection, can, signOut, recheck } = useSession()
  const explore = can('library.read')
  // Requesting happens on Explore and title pages; this list is the approver's view (backlog #26).
  const requests = can('requests.approve') && can('requests.read')

  const leave = () =>
    confirm({
      title: 'Sign out?',
      message: connection?.minted
        ? 'This phone will forget the server, and its device token will be revoked. You can sign in again at any time.'
        : 'This phone will forget the server. The API token you pasted is not revoked, since other apps or scripts may use it; revoke it in the web app if nothing needs it.',
      confirmLabel: 'Sign out',
      action: async () => {
        if ((await signOut()) === 'unrevoked') {
          Alert.alert('Signed out on this phone', 'The server could not be reached, so this phone’s token still works. Revoke it in the web app under Settings → Connect a phone.')
        }
      },
    })

  return (
    <Screen>
      {(explore || requests) && (
        <List>
          {explore && <ListRow title="Explore" href={routes.explore} chevron />}
          {requests && <ListRow title="Requests" href={routes.requests} chevron />}
        </List>
      )}
      <SectionHeader title="Account" />
      <List>
        {user ? (
          <ListRow title={user.name} subtitle={user.roles.join(', ') || 'No roles'} />
        ) : unreachable ? (
          <ListRow title="Account" subtitle="The server could not be reached, so account details and some options are hidden." wrap onPress={recheck} trailing={<Text tone="mutedForeground">Retry</Text>} />
        ) : (
          <ListRow title="Account" subtitle="Loading account…" />
        )}
        <ListRow title="Server" subtitle={connection?.serverURL} wrap />
        <ListRow title="App version" trailing={<Text tone="mutedForeground">{Constants.expoConfig?.version ?? 'Unknown'}</Text>} />
      </List>
      <Button label="Sign out" variant="outline" onPress={leave} />
    </Screen>
  )
}
