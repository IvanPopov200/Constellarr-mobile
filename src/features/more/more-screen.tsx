import Constants from 'expo-constants'
import { StyleSheet, View } from 'react-native'

import { useSession } from '@/session/session'
import { signOutNote } from '@/session/sign-out'
import { colors, radius, space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { TagPill } from '@/ui/cinematic'
import { confirm, notify } from '@/ui/confirm'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { Text } from '@/ui/text'

// Calendar, Requests for those who approve them, the signed-in account, and signing out; administration stays in the web app.
export function MoreScreen() {
  const { user, unreachable, connection, can, signOut, recheck } = useSession()
  const calendar = can('library.read')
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
        const note = signOutNote(await signOut())
        if (note) notify(note.title, note.message)
      },
    })

  return (
    <Screen>
      {user ? (
        <View style={styles.profile}>
          <Avatar name={user.name} size={56} />
          <View style={styles.profileInfo}>
            <Text variant="heading" numberOfLines={1}>
              {user.name}
            </Text>
            {user.roles.length > 0 ? (
              <View style={styles.roles}>
                {user.roles.map((role) => (
                  <TagPill key={role} label={role} />
                ))}
              </View>
            ) : (
              <Text variant="label" tone="mutedForeground">
                No roles
              </Text>
            )}
          </View>
        </View>
      ) : unreachable ? (
        <List>
          <ListRow title="Account" subtitle="The server could not be reached, so account details and some options are hidden." wrap onPress={recheck} trailing={<Text tone="mutedForeground">Retry</Text>} />
        </List>
      ) : (
        <List>
          <ListRow title="Account" subtitle="Loading account…" />
        </List>
      )}

      {(calendar || requests) && (
        <View style={styles.section}>
          <SectionHeader title="Navigate" />
          <List>
            {calendar && (
              <ListRow
                title="Calendar"
                subtitle="Upcoming movies, episodes, and albums"
                leading={
                  <View style={styles.iconWrap}>
                    <Icon ios="calendar" android="calendar_month" size={18} />
                  </View>
                }
                href={routes.calendar}
                chevron
              />
            )}
            {requests && (
              <ListRow
                title="Requests"
                subtitle="Review and approve title requests"
                leading={
                  <View style={styles.iconWrap}>
                    <Icon ios="tray.full" android="inbox" size={18} />
                  </View>
                }
                href={routes.requests}
                chevron
              />
            )}
          </List>
        </View>
      )}

      <View style={styles.section}>
        <SectionHeader title="Connection" />
        <List>
          <ListRow title="Server" subtitle={connection?.serverURL} wrap />
          <ListRow title="App version" trailing={<Text tone="mutedForeground">{Constants.expoConfig?.version ?? 'Unknown'}</Text>} />
        </List>
      </View>

      <Button label="Sign out" variant="outline" onPress={leave} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    padding: space.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  profileInfo: { flex: 1, minWidth: 0, gap: space.xs + 2 },
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  section: { gap: space.sm },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    backgroundColor: colors.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
