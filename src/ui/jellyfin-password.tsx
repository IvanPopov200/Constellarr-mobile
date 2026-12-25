import { useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native'

import { ApiError, type ApiClient } from '@/api/client'
import { connectPlayback } from '@/api/jellyfin'
import { maySendSecret } from '@/session/consent'
import { useApi, useSession } from '@/session/session'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { Text } from '@/ui/text'
import { TextField } from '@/ui/text-field'

// Sends the password once, after the Not encrypted warning when it would cross the internet in the clear; false when declined
// or when signal has aborted, before or after the warning.
export async function sendPassword(client: ApiClient, serverURL: string, password: string, signal: AbortSignal) {
  if (signal.aborted || !(await maySendSecret(serverURL, 'Jellyfin password')) || signal.aborted) return false
  await connectPlayback(client, password, signal)
  return !signal.aborted
}

// The password lives only in this field: it is sent once, cleared whatever the answer, and never stored or logged. signal gives
// the life of what it is for, such as the account a heart was pressed for or the page that asked: once it has aborted, or is
// not there, nothing is sent and nothing calls back, so a password step cannot finish for someone who has since left. The
// connection is the one the sheet opened with, so a password typed for one server never goes to the next.
export function JellyfinPassword({ note, signal, onConnected, onClose }: { note: string; signal: () => AbortSignal | undefined; onConnected: () => void; onClose: () => void }) {
  const api = useApi()
  const address = useSession().connection?.serverURL ?? ''
  const [{ client, serverURL }] = useState({ client: api, serverURL: address })
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const submit = async () => {
    const sent = password
    const life = signal()
    setPassword('')
    if (!life || life.aborted) return onClose()
    setBusy(true)
    setError(undefined)
    try {
      if (await sendPassword(client, serverURL, sent, life)) onConnected()
      else if (!life.aborted) setBusy(false)
    } catch (failure) {
      if (life.aborted) return
      setError(failure instanceof ApiError ? failure.message : 'Something went wrong while connecting playback.')
      setBusy(false)
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.root}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text variant="heading">Connect playback to Jellyfin</Text>
        <Text tone="mutedForeground">{note}</Text>
        <TextField
          label="Jellyfin password"
          secureTextEntry
          textContentType="password"
          autoComplete="password"
          returnKeyType="go"
          value={password}
          onChangeText={setPassword}
          onSubmitEditing={() => password && void submit()}
        />
        {error ? <Callout tone="danger">{error}</Callout> : null}
        <View style={styles.actions}>
          <Button label="Connect" busy={busy} disabled={!password} onPress={() => void submit()} />
          <Button label="Close" variant="outline" onPress={onClose} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', alignSelf: 'center', width: '100%', maxWidth: 480, gap: space.md, padding: space.xl },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
})
