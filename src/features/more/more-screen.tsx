import { useQuery } from '@tanstack/react-query'
import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application'
import { Image } from 'expo-image'
import { createdAt, manifest } from 'expo-updates'
import { Linking, StyleSheet, View } from 'react-native'

import { serverVersion } from '@/api/operations'
import { useApi, useSession } from '@/session/session'
import { signOutNote } from '@/session/sign-out'
import { colors, radius, space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { TagPill } from '@/ui/cinematic'
import { confirm, notify } from '@/ui/confirm'
import { formatDate } from '@/ui/format'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { routes } from '@/ui/routes'
import { Screen } from '@/ui/screen'
import { SectionHeader } from '@/ui/section-header'
import { Text } from '@/ui/text'

// The app config describes the running update, so the installed build is read from the binary. Only an update names a commit.
const commit = (manifest as { metadata?: { commit?: string } }).metadata?.commit
const pages = {
  Support: 'https://constellarr.stream/support/',
  'Privacy policy': 'https://constellarr.stream/privacy/',
  'Terms of use': 'https://constellarr.stream/terms/',
  'Source code': 'https://github.com/IvanPopov200/Constellarr-mobile',
}

function ServerVersion() {
  const api = useApi()
  const query = useQuery({ queryKey: ['auth', 'version'], queryFn: ({ signal }) => serverVersion(api, signal), staleTime: Infinity })
  return (
    <ListRow title="Server version" onPress={query.isError ? () => void query.refetch() : undefined}
      trailing={<Text tone="mutedForeground">{query.isError ? 'Unavailable · Retry' : query.data || 'Loading…'}</Text>} />
  )
}

export function MoreScreen() {
  const { user, unreachable, connection, can, signOut, recheck } = useSession()
  const calendar = can('library.read')
  const requests = can('requests.read')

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
            {user.jellyfinRemoved ? (
              <Text variant="label" tone="signal">Jellyfin account removed. Ask the server owner to check your account.</Text>
            ) : user.jellyfinId ? <Text variant="label" tone="mutedForeground">Linked to Jellyfin</Text> : null}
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
                subtitle={can('requests.approve') ? 'Review and approve requests' : 'Follow your requests'}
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
          {can('monitoring.read') && <ServerVersion />}
          <ListRow title="App version" trailing={<Text tone="mutedForeground">{nativeApplicationVersion ?? 'Unknown'}{nativeBuildVersion ? ` (${nativeBuildVersion})` : ''}</Text>} />
          <ListRow title="Downloaded update" trailing={<Text tone="mutedForeground">{commit ? `${formatDate(createdAt?.toISOString())} · ${commit}` : 'None'}</Text>} />
        </List>
      </View>

      <View style={styles.section}>
        <SectionHeader title="Help and information" />
        <List>
          {Object.entries(pages).map(([title, url]) => (
            <ListRow key={url} title={title} chevron onPress={() => void Linking.openURL(url).catch(() => notify('Cannot open page', url))} />
          ))}
        </List>
        {/* TMDB's API terms require this notice and its logo. */}
        <View style={styles.credit}>
          <Image source={require('@/assets/images/tmdb.svg')} style={styles.creditLogo} contentFit="contain" accessible accessibilityLabel="TMDB" />
          <Text variant="caption" tone="faintForeground" style={styles.creditText}>This product uses the TMDB API but is not endorsed or certified by TMDB.</Text>
        </View>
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
  credit: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.xs },
  creditLogo: { width: 76, height: 10 },
  creditText: { flex: 1 },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    backgroundColor: colors.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
