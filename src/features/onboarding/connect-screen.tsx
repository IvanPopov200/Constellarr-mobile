import Constants from 'expo-constants'
import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { pair, requiresSignInMethod, signIn, status, type AuthStatus } from '@/api/auth'
import { createClient } from '@/api/client'
import { createJob } from '@/features/onboarding/job'
import { addressProblem, signInProblem, type Way } from '@/features/onboarding/problems'
import { signInWays } from '@/features/onboarding/ways'
import { maySendSecret } from '@/session/consent'
import { UndoFailed } from '@/session/credentials'
import { useSession } from '@/session/session'
import { deviceName, normalizeCode, normalizeServerURL, parseLink, parseToken } from '@/session/setup'
import type { Saved } from '@/session/storage'
import { colors, radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Callout } from '@/ui/callout'
import { Icon } from '@/ui/icon'
import { List, ListRow } from '@/ui/list'
import { Segmented } from '@/ui/segmented'
import { Text } from '@/ui/text'
import { TextField } from '@/ui/text-field'

type Server = { serverURL: string; status: AuthStatus }
type Link = { serverURL: string; code: string }

const labels: Record<Way, string> = { local: 'Password', jellyfin: 'Jellyfin', code: 'Code', token: 'Token' }

// Signed-out calls need no token; the server ignores one it cannot read on its public routes.
const anonymous = (serverURL: string) => createClient({ serverURL, token: '' })

// The web app's Connect a phone link, constellarr://connect?server=…&code=…, opens here; each new link starts over, but a
// cancelled sign-in the keystore kept is still reported, since it may return on the next launch.
export function ConnectScreen() {
  const params = useLocalSearchParams()
  const link = parseLink(params)
  const [undoFailed, setUndoFailed] = useState<string>()
  return (
    <Connect
      key={JSON.stringify(link)}
      link={link && 'value' in link ? link.value : null}
      linkError={link && 'error' in link ? link.error : undefined}
      undoFailed={undoFailed}
      onUndoFailed={setUndoFailed}
    />
  )
}

// Check the address first. Constellarr decides which account matches the name and password.
// A link only pairs with the server it names, shown in full, until the person chooses to enter an address instead.
function Connect({ link, linkError, undoFailed, onUndoFailed }: { link: Link | null; linkError?: string; undoFailed?: string; onUndoFailed: (message: string) => void }) {
  const { connect, savedProblem } = useSession()
  const [linked, setLinked] = useState(link)
  const [address, setAddress] = useState('')
  const [server, setServer] = useState<Server>()
  const [way, setWay] = useState<Way>('local')
  const [legacy, setLegacy] = useState(false)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [token, setToken] = useState('')
  const [addressError, setAddressError] = useState(linkError)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [{ run, cancel }] = useState(() => createJob(setBusy))

  useEffect(() => cancel, [cancel])

  // Nothing typed for one server or way is kept for another.
  const forgetTyped = () => {
    setPassword('')
    setCode('')
    setToken('')
    setError(undefined)
  }
  const choose = (next?: Server) => {
    cancel()
    setLegacy(false)
    setWay('local')
    setName('')
    setServer(next)
    forgetTyped()
  }

  const check = (input: string) => {
    const serverURL = normalizeServerURL(input)
    setAddressError('error' in serverURL ? serverURL.error : undefined)
    if ('error' in serverURL) return
    return run(
      (signal) => status(anonymous(serverURL.value), signal),
      (answer) => {
        setServer({ serverURL: serverURL.value, status: answer })
        forgetTyped()
      },
      (failure) => {
        setServer(undefined)
        setAddressError(addressProblem(failure))
      },
    )
  }

  const leaveLink = () => {
    setLinked(null)
    choose(undefined)
  }

  const jellyfin = server?.status.jellyfin === true
  const ways = signInWays(legacy && jellyfin, linked !== null)
  const method = ways.includes(way) ? way : ways[0]
  const pairingCode = linked?.code ?? normalizeCode(code)
  const optionalPassword = jellyfin && (!legacy || method === 'jellyfin')
  const ready = Boolean(method === 'token' ? token.trim() : method === 'code' ? pairingCode : name.trim() && (password || optionalPassword))

  // Mints a device token by pairing or signing in.
  const mint = (serverURL: string, signal: AbortSignal) => {
    const client = anonymous(serverURL)
    const device = deviceName(Constants.deviceName, Platform.OS)
    if (method === 'code') return pair(client, { code: pairingCode, device }, signal)
    const account = method === 'jellyfin' ? 'jellyfin' : legacy || !jellyfin ? 'local' : undefined
    return signIn(client, { name: name.trim(), password, method: account, device }, signal)
  }

  // A link pairs only with the server it names; otherwise the address the server answered at.
  const submit = () => {
    const serverURL = linked?.serverURL ?? server?.serverURL
    if (!serverURL || !ready) return
    return run(
      async (signal) => {
        const pasted = method === 'token' ? parseToken(token, serverURL) : null
        if (pasted && 'error' in pasted) return setError(pasted.error)
        setError(undefined)
        if (!(await maySendSecret(serverURL, method === 'code' ? 'pairing code' : method === 'token' ? 'token' : 'password'))) return
        const next: Saved = pasted ? { ...pasted.value, minted: false } : { serverURL, token: (await mint(serverURL, signal)).token, minted: true }
        await connect(next, signal)
      },
      () => undefined,
      (failure) => {
        if (failure instanceof UndoFailed) return onUndoFailed(failure.message)
        if (method === 'local' && !legacy && jellyfin && requiresSignInMethod(failure)) {
          setLegacy(true)
          setError('This server uses separate sign-ins. Choose Password for Constellarr or Jellyfin for a Jellyfin account.')
          return
        }
        setError(signInProblem(failure, method))
      },
    )
  }

  return (
    <SafeAreaView style={styles.screen}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.ambient]} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.mark}>
            <Icon ios="sparkles" android="auto_awesome" size={24} tone="foreground" />
          </View>
          {undoFailed ? <Callout tone="warning" title="Cancelled sign-in kept">{undoFailed}</Callout> : null}
          {savedProblem ? <Callout tone="warning" title="Signed out">{savedProblem}</Callout> : null}
          {linked ? (
            <>
              <View style={styles.heading}>
                <Text variant="pageTitle">Pair this phone</Text>
                <Text tone="mutedForeground">This link pairs the phone with the server below. Continue only if this is the address of your Constellarr server.</Text>
              </View>
              <List>
                <ListRow title="Server" subtitle={linked.serverURL} wrap />
              </List>
              {error ? <Callout tone="danger">{error}</Callout> : null}
              <Button label="Pair this phone" busy={busy} onPress={submit} />
              <Button label="Enter an address instead" variant="outline" onPress={leaveLink} />
            </>
          ) : !server ? (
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
                onChangeText={(text) => {
                  cancel()
                  setAddress(text)
                }}
                onSubmitEditing={() => check(address)}
                error={addressError}
              />
              <Button label="Continue" busy={busy} disabled={!address.trim()} onPress={() => check(address)} />
              <Text variant="label" tone="mutedForeground">To pair faster, open Settings → Connect a phone in the web app and scan the QR code with your camera.</Text>
            </>
          ) : (
            <>
              <View style={styles.heading}>
                <Text variant="pageTitle">Sign in</Text>
              </View>
              <List>
                <ListRow title="Server" subtitle={server.serverURL} wrap trailing={<Text tone="mutedForeground">Change</Text>} onPress={() => choose(undefined)} />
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
                    options={ways.map((value) => ({ value, label: labels[value] }))}
                    value={method}
                    onChange={(next) => {
                      cancel()
                      setWay(next)
                      forgetTyped()
                    }}
                  />
                  {method === 'local' || method === 'jellyfin' ? (
                    <>
                      {optionalPassword && <Text variant="label" tone="mutedForeground">Use your server account. If your Jellyfin account has no password, leave it blank.</Text>}
                      <TextField label={method === 'jellyfin' ? 'Jellyfin name' : 'Name'} textContentType="username" autoComplete="username" returnKeyType="next" value={name} onChangeText={setName} />
                      <TextField label="Password" secureTextEntry textContentType="password" autoComplete="password" returnKeyType="go" value={password} onChangeText={setPassword} onSubmitEditing={submit} />
                    </>
                  ) : method === 'code' ? (
                    <>
                      <Text tone="mutedForeground">Enter the code from Settings → Connect a phone in the web app. It works once and expires in 10 minutes.</Text>
                      <TextField label="Pairing code" autoCapitalize="characters" returnKeyType="go" value={code} onChangeText={setCode} onSubmitEditing={submit} />
                    </>
                  ) : (
                    <>
                      <Text tone="mutedForeground">Paste an API token or the setup text copied from Settings in the web app. Signing out later only forgets a pasted token; it keeps working for anything else that uses it.</Text>
                      <TextField label="Token or setup text" placeholder="ctlr_…" secureTextEntry value={token} onChangeText={setToken} />
                    </>
                  )}
                  {error ? <Callout tone="danger">{error}</Callout> : null}
                  <Button label={method === 'code' ? 'Pair this phone' : method === 'token' ? 'Connect' : 'Sign in'} busy={busy} disabled={!ready} onPress={submit} />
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
  flex: { flex: 1 },
  ambient: { backgroundImage: 'radial-gradient(ellipse 75% 45% at 50% 0%, rgba(255,255,255,0.08) 0%, rgba(10,10,11,0) 70%)' },
  content: { flexGrow: 1, justifyContent: 'center', width: '100%', maxWidth: 520, alignSelf: 'center', padding: space.xl, gap: space.lg },
  mark: {
    width: 52,
    height: 52,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heading: { gap: space.sm, marginBottom: space.xs },
})
