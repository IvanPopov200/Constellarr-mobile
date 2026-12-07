import Constants from 'expo-constants'
import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { pair, signIn, status, type AuthStatus } from '@/api/auth'
import { createClient, type Connection } from '@/api/client'
import { addressProblem, signInProblem, type Way } from '@/features/onboarding/problems'
import { useSession } from '@/session/session'
import { deviceName, normalizeCode, normalizeServerURL, parseSetup } from '@/session/setup'
import { colors, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { List, ListRow } from '@/ui/list'
import { Segmented } from '@/ui/segmented'
import { Text } from '@/ui/text'
import { TextField } from '@/ui/text-field'

type Server = { serverURL: string; status: AuthStatus }

// Signed-out calls need no token; the server ignores one it cannot read on its public routes.
const anonymous = (serverURL: string) => createClient({ serverURL, token: '' })

// First the address, checked against the server; then a password, Jellyfin, a pairing code, or a pasted token.
// The web app's Connect a phone link, constellarr://connect?server=…&code=…, opens here with both filled in.
export function ConnectScreen() {
  const params = useLocalSearchParams<{ server?: string; code?: string }>()
  const { connect } = useSession()
  const [address, setAddress] = useState(params.server ?? '')
  const [server, setServer] = useState<Server>()
  const [way, setWay] = useState<Way>(params.code ? 'code' : 'local')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState(params.code ?? '')
  const [token, setToken] = useState('')
  const [addressError, setAddressError] = useState<string>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const check = async (input: string) => {
    const serverURL = normalizeServerURL(input)
    setAddressError('error' in serverURL ? serverURL.error : undefined)
    if ('error' in serverURL) return
    setBusy(true)
    try {
      setServer({ serverURL: serverURL.value, status: await status(anonymous(serverURL.value)) })
      setError(undefined)
    } catch (failure) {
      setServer(undefined)
      setAddressError(addressProblem(failure))
    } finally {
      setBusy(false)
    }
  }

  // A link from the web app checks its server at once; a mistyped address waits for Continue.
  useEffect(() => {
    const linked = params.server ? normalizeServerURL(params.server) : null
    if (!linked || 'error' in linked) return
    const controller = new AbortController()
    status(anonymous(linked.value), controller.signal).then(
      (answer) => setServer({ serverURL: linked.value, status: answer }),
      (failure: unknown) => controller.signal.aborted || setAddressError(addressProblem(failure)),
    )
    return () => controller.abort()
  }, [params.server])

  const submit = async () => {
    if (!server) return
    setError(undefined)
    setBusy(true)
    try {
      const device = deviceName(Constants.deviceName, Platform.OS)
      let next: Connection
      if (way === 'token') {
        const setup = token.trim().startsWith('{') ? parseSetup(token) : null
        if (setup && 'error' in setup) return setError(setup.error)
        next = setup ? setup.value : { serverURL: server.serverURL, token: token.trim() }
      } else {
        const client = anonymous(server.serverURL)
        const access = way === 'code' ? await pair(client, { code: normalizeCode(code), device }) : await signIn(client, { name: name.trim(), password, method: way, device })
        next = { serverURL: server.serverURL, token: access.token }
      }
      await connect(next)
    } catch (failure) {
      setError(signInProblem(failure, way))
    } finally {
      setBusy(false)
    }
  }

  const ready = way === 'token' ? token.trim() : way === 'code' ? normalizeCode(code) : name.trim() && password
  const ways: { value: Way; label: string }[] = [
    { value: 'local', label: 'Password' },
    ...(server?.status.jellyfin ? [{ value: 'jellyfin' as const, label: 'Jellyfin' }] : []),
    { value: 'code', label: 'Code' },
    { value: 'token', label: 'Token' },
  ]

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.screen}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {!server ? (
            <>
              <View style={styles.heading}>
                <Text variant="pageTitle">Connect to Constellarr</Text>
                <Text tone="mutedForeground">Enter the address of your Constellarr server, the one you open in a browser.</Text>
              </View>
              <TextField
                label="Server address"
                placeholder="http://192.168.1.10:8080"
                keyboardType="url"
                textContentType="URL"
                returnKeyType="go"
                value={address}
                onChangeText={setAddress}
                onSubmitEditing={() => check(address)}
                error={addressError}
              />
              <Button label="Continue" busy={busy} disabled={!address.trim()} onPress={() => check(address)} />
            </>
          ) : (
            <>
              <View style={styles.heading}>
                <Text variant="pageTitle">Sign in</Text>
              </View>
              <List>
                <ListRow title="Server" subtitle={server.serverURL} trailing={<Text tone="mutedForeground">Change</Text>} onPress={() => setServer(undefined)} />
              </List>
              {server.status.setupRequired ? (
                <>
                  <Callout tone="warning" title="Finish setup in the web app">
                    This server has no accounts yet. Open its address in a browser, create the administrator account, then check again.
                  </Callout>
                  <Button label="Check again" busy={busy} onPress={() => check(server.serverURL)} />
                </>
              ) : (
                <>
                  <Segmented
                    options={ways}
                    value={way}
                    onChange={(next) => {
                      setWay(next)
                      setError(undefined)
                    }}
                  />
                  {way === 'local' || way === 'jellyfin' ? (
                    <>
                      <TextField label={way === 'jellyfin' ? 'Jellyfin name' : 'Name'} textContentType="username" autoComplete="username" returnKeyType="next" value={name} onChangeText={setName} />
                      <TextField label="Password" secureTextEntry textContentType="password" autoComplete="password" returnKeyType="go" value={password} onChangeText={setPassword} onSubmitEditing={() => ready && submit()} />
                    </>
                  ) : way === 'code' ? (
                    <>
                      <Text tone="mutedForeground">In the web app, open Settings → Connect a phone and enter the code it shows. Scanning its QR code with the camera fills this in.</Text>
                      <TextField label="Pairing code" autoCapitalize="characters" returnKeyType="go" value={code} onChangeText={setCode} onSubmitEditing={() => ready && submit()} />
                    </>
                  ) : (
                    <>
                      <Text tone="mutedForeground">Paste an API token or the setup text copied from Settings in the web app.</Text>
                      <TextField label="Token or setup text" placeholder="ctlr_…" secureTextEntry value={token} onChangeText={setToken} />
                    </>
                  )}
                  {error ? <Callout tone="danger">{error}</Callout> : null}
                  <Button label={way === 'code' ? 'Pair this phone' : way === 'token' ? 'Connect' : 'Sign in'} busy={busy} disabled={!ready} onPress={submit} />
                </>
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, justifyContent: 'center', padding: space.xl, gap: space.lg },
  heading: { gap: space.sm, marginBottom: space.sm },
})
