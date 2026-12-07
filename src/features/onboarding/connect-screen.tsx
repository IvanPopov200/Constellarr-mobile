import { useState } from 'react'
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { ApiError } from '@/api/client'
import { useSession } from '@/session/session'
import { normalizeServerURL, parseSetup } from '@/session/setup'
import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Text } from '@/ui/text'
import { TextField } from '@/ui/text-field'

function problem(error: unknown) {
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again.'
  if (error.kind === 'unauthorized') return 'The server did not accept that token. Create a new one in the web app.'
  if (error.kind === 'network') return 'The server could not be reached. Check the address and that this phone is on the same network or VPN.'
  return error.message
}

// Takes the address and device token the web app issues; pasting the whole setup text fills both.
export function ConnectScreen() {
  const { connect } = useSession()
  const [address, setAddress] = useState('')
  const [token, setToken] = useState('')
  const [addressError, setAddressError] = useState<string>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const changeToken = (text: string) => {
    const setup = text.trim().startsWith('{') ? parseSetup(text) : null
    if (setup && 'value' in setup) {
      setAddress(setup.value.serverURL)
      setToken(setup.value.token)
    } else {
      setToken(text)
    }
  }

  const submit = async () => {
    const serverURL = normalizeServerURL(address)
    setAddressError('error' in serverURL ? serverURL.error : undefined)
    setError(undefined)
    if ('error' in serverURL) return
    setBusy(true)
    try {
      await connect({ serverURL: serverURL.value, token: token.trim() })
    } catch (failure) {
      setError(problem(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.content}>
        <View style={styles.heading}>
          <Text variant="pageTitle">Connect to Constellarr</Text>
          <Text tone="mutedForeground">Enter your server address and the device token from Settings in the web app.</Text>
        </View>
        <TextField label="Server address" placeholder="http://192.168.1.10:8080" keyboardType="url" value={address} onChangeText={setAddress} error={addressError} />
        <TextField label="Device token" placeholder="ctlr_…" secureTextEntry value={token} onChangeText={changeToken} error={error} />
        <Button label="Connect" busy={busy} disabled={!address.trim() || !token.trim()} onPress={submit} />
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, justifyContent: 'center', padding: space.xl, gap: space.lg },
  heading: { gap: space.sm, marginBottom: space.sm },
})
