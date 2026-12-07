import { sendsInTheClear } from '@/session/setup'
import { confirm } from '@/ui/confirm'

// Resolves true when a secret may go to the server: the connection is encrypted or stays on the person's network, or
// they accept the "Not encrypted" warning, which is asked again for every secret.
export const maySendSecret = (serverURL: string, secret: string) =>
  !sendsInTheClear(serverURL)
    ? Promise.resolve(true)
    : confirm({
        title: 'Not encrypted',
        message: `${serverURL} uses http:// and is not on your home network or tailnet, so your ${secret} and everything after it would cross the internet unencrypted, where others could read or change it. Use an https:// address if the server has one.`,
        confirmLabel: 'Send anyway',
        action: async () => undefined,
      })
