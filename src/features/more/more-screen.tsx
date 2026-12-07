import { StyleSheet, View } from 'react-native'

import { useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Screen } from '@/ui/screen'
import { Text } from '@/ui/text'

// Requests, subtitles, system status, and settings will hang off this screen.
export function MoreScreen() {
  const { user, connection, disconnect } = useSession()
  return (
    <Screen>
      <View style={styles.account}>
        <Text variant="heading">{user?.name ?? 'Signed in'}</Text>
        <Text tone="mutedForeground">{connection?.serverURL}</Text>
      </View>
      <Button label="Disconnect" variant="outline" onPress={disconnect} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  account: { gap: space.xs },
})
