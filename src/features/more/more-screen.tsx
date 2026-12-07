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
  const { user, connection, can, signOut } = useSession()
  const explore = can('library.read')
  // Requesting happens on Explore and title pages; this list is the approver's view (backlog #26).
  const requests = can('requests.approve') && can('requests.read')

  const leave = () =>
    confirm({
      title: 'Sign out?',
      message: 'This phone will forget the server, and its device token will be revoked. You can sign in again at any time.',
      confirmLabel: 'Sign out',
      action: async () => {
        if (!(await signOut())) {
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
        <ListRow title={user?.name ?? 'Account'} subtitle={user ? user.roles.join(', ') || 'No roles' : 'Account details appear once the server answers.'} wrap={!user} />
        <ListRow title="Server" subtitle={connection?.serverURL} />
        <ListRow title="App version" trailing={<Text tone="mutedForeground">{Constants.expoConfig?.version ?? 'Unknown'}</Text>} />
      </List>
      <Button label="Sign out" variant="outline" onPress={leave} />
    </Screen>
  )
}
