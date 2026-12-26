import { useQuery } from '@tanstack/react-query'
import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application'
import { Image } from 'expo-image'
import { createdAt, isEnabled, manifest } from 'expo-updates'
import { useEffect, useState } from 'react'
import { Linking, Platform, StyleSheet, Switch, View } from 'react-native'

import { serverVersion } from '@/api/operations'
import { betaUpdates, setBetaUpdates } from '@/session/beta-updates'
import { useApi, useSession } from '@/session/session'
import { signOutNote } from '@/session/sign-out'
import { colors, space } from '@/theme/tokens'
import { Avatar } from '@/ui/avatar'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { confirm, notify } from '@/ui/confirm'
import { formatDate } from '@/ui/format'
import { List, ListRow } from '@/ui/list'
import { Sheet } from '@/ui/sheet'
import { Text } from '@/ui/text'

// The app config describes the running update, so the installed build is read from the binary. Only an update names a commit.
const update = (manifest as { metadata?: { commit?: string; channel?: string } }).metadata
const pages = {
  Support: 'https://constellarr.stream/support/',
  'Privacy policy': 'https://constellarr.stream/privacy/',
  'Terms of use': 'https://constellarr.stream/terms/',
  'Source code': 'https://github.com/IvanPopov200/Constellarr-mobile',
}

function ServerVersion() {
  const api = useApi()
  const { data } = useQuery({ queryKey: ['auth', 'version'], queryFn: ({ signal }) => serverVersion(api, signal), staleTime: Infinity })
  return data ? <Text tone="mutedForeground">{data}</Text> : null
}

function BetaUpdates() {
  const [on, setOn] = useState<boolean>()
  useEffect(() => void betaUpdates().then(setOn, () => {}), [])
  const change = (next: boolean) => setBetaUpdates(next).then(() => setOn(next), () => notify('Beta updates not changed', 'The app could not save this. Try again.'))
  return (
    <ListRow
      title="Beta updates"
      subtitle="Get small updates early and help test them. The first one arrives after you restart the app twice."
      wrap
      trailing={
        <Switch accessibilityLabel="Beta updates" value={on ?? false} disabled={on === undefined} trackColor={{ false: colors.secondary, true: colors.success }} thumbColor={colors.foreground} onValueChange={change} />
      }
    />
  )
}

// The person, their server, and the way out, over whichever page opened it.
export function AccountScreen() {
  const { user, unreachable, connection, can, signOut, recheck } = useSession()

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

  const profile = user ? [user.roles.map((role) => role.charAt(0).toUpperCase() + role.slice(1)).join(', ') || 'No roles', user.jellyfinId && !user.jellyfinRemoved && 'Linked to Jellyfin'].filter(Boolean).join(' · ') : unreachable ? 'The server could not be reached' : 'Loading account…'
  return (
    <Sheet title={user?.name ?? 'Account'} note={profile} leading={user ? <Avatar name={user.name} size={52} /> : undefined}>
      {user?.jellyfinRemoved ? (
        <Callout tone="warning" title="Jellyfin account removed">
          Ask the server owner to check your account.
        </Callout>
      ) : null}
      {!user && unreachable ? (
        <Callout tone="warning" title="Account details are hidden" action={<Button label="Try again" size="sm" variant="outline" onPress={recheck} />}>
          Some options are missing until the server answers.
        </Callout>
      ) : null}

      <List>
        <ListRow title="Server" subtitle={connection?.serverURL} wrap trailing={can('monitoring.read') ? <ServerVersion /> : undefined} />
        <ListRow title="App version" trailing={<Text tone="mutedForeground">{[nativeApplicationVersion ?? 'Unknown', nativeBuildVersion && `(${nativeBuildVersion})`].filter(Boolean).join(' ')}</Text>} />
        <ListRow title="Downloaded update" trailing={<Text tone="mutedForeground">{update?.commit ? [formatDate(createdAt?.toISOString()), update.commit, update.channel].filter(Boolean).join(' · ') : 'None'}</Text>} />
        {Platform.OS === 'android' && isEnabled ? <BetaUpdates /> : null}
      </List>

      <List>
        {Object.entries(pages).map(([title, url]) => (
          <ListRow key={url} title={title} chevron onPress={() => void Linking.openURL(url).catch(() => notify('Cannot open page', url))} />
        ))}
      </List>

      <List>
        <ListRow title="Sign out" onPress={leave} />
      </List>

      {/* TMDB's API terms require this notice and its logo. */}
      <View style={styles.credit}>
        <Image source={require('@/assets/images/tmdb.svg')} style={styles.creditLogo} contentFit="contain" accessible accessibilityLabel="TMDB" />
        <Text variant="caption" tone="faintForeground" style={styles.creditText}>
          This product uses the TMDB API but is not endorsed or certified by TMDB.
        </Text>
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  credit: { alignItems: 'center', gap: space.sm, paddingHorizontal: space.xl },
  creditLogo: { width: 76, height: 10 },
  creditText: { textAlign: 'center' },
})
