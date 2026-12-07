import { Alert, Platform } from 'react-native'

import { describeError } from '@/ui/errors'

type Confirmation = {
  title: string
  // Says exactly what will happen, e.g. "Inception and its 42 GB file will be deleted from disk."
  message: string
  confirmLabel: string
  destructive?: boolean
  action: () => Promise<unknown>
}

// Guards a consequential action with the native alert. A failure stays on screen with the reason until dismissed or retried.
// Resolves true once the action succeeded, false if the person cancelled.
export function confirm({ title, message, confirmLabel, destructive = true, action }: Confirmation) {
  if (Platform.OS === 'web') return confirmInBrowser(title, message, confirmLabel, action)
  return new Promise<boolean>((resolve) => {
    const cancel = { text: 'Cancel', style: 'cancel' as const, onPress: () => resolve(false) }
    const run = async () => {
      try {
        await action()
        resolve(true)
      } catch (error) {
        Alert.alert(`${confirmLabel} failed`, describeError(error).note, [cancel, { text: 'Try again', onPress: run }], { onDismiss: () => resolve(false) })
      }
    }
    Alert.alert(title, message, [cancel, { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: run }], { cancelable: true, onDismiss: () => resolve(false) })
  })
}

// Alert.alert does nothing in the browser build, so the development-only web app asks with the browser's own dialog.
async function confirmInBrowser(title: string, message: string, confirmLabel: string, action: () => Promise<unknown>) {
  let question = `${title}\n\n${message}`
  while (globalThis.confirm(question)) {
    try {
      await action()
      return true
    } catch (error) {
      question = `${confirmLabel} failed\n\n${describeError(error).note}\n\nTry again?`
    }
  }
  return false
}

// A notice the person must read before going on; Alert.alert does nothing in the browser build, so it uses the browser's.
export function notify(title: string, message: string) {
  if (Platform.OS === 'web') globalThis.alert(`${title}\n\n${message}`)
  else Alert.alert(title, message)
}
