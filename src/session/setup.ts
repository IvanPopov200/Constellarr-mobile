import type { Connection } from '@/api/client'

export type Parsed<T> = { value: T } | { error: string }

// Accepts what the web app accepts for a phone-reachable address: http(s), a host, a plain base path.
export function normalizeServerURL(input: string): Parsed<string> {
  const trimmed = input.trim()
  if (!trimmed) return { error: 'Enter the address of your Constellarr server.' }
  const match = /^(https?):\/\/([^/?#@\s]+)(\/[^?#\s]*)?$/i.exec(trimmed)
  if (!match) return { error: 'Enter a full address, for example http://192.168.1.10:8080.' }
  const [, scheme, host, path = ''] = match
  return { value: `${scheme.toLowerCase()}://${host}${path.replace(/\/+$/, '')}` }
}

// The setup text the web app copies from Settings: {"version":1,"serverURL":"…","token":"…"}.
export function parseSetup(text: string): Parsed<Connection> {
  let setup: unknown
  try {
    setup = JSON.parse(text)
  } catch {
    return { error: 'That is not a Constellarr connection. Copy setup from the web app and paste it again.' }
  }
  const { version, serverURL, token } = (setup ?? {}) as Record<string, unknown>
  if (version !== 1 || typeof serverURL !== 'string' || typeof token !== 'string' || !token) {
    return { error: 'That connection is from a version of Constellarr this app does not understand.' }
  }
  const address = normalizeServerURL(serverURL)
  return 'error' in address ? address : { value: { serverURL: address.value, token } }
}

// The name this phone gives its token, shown with the account's devices in the web app; the server allows 64 characters.
export function deviceName(name: string | undefined, os: string) {
  const trimmed = name?.trim().slice(0, 64)
  return trimmed || (os === 'ios' ? 'iPhone' : 'Android phone')
}

// The link the web app's Connect a phone shows: constellarr://connect?server=<address>&code=<code>.
// Codes are base32, so case and spacing typed by hand do not matter.
export const normalizeCode = (code: string) => code.replace(/[\s-]/g, '').toUpperCase()
