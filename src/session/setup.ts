import type { Connection } from '@/api/client'

export type Parsed<T> = { value: T } | { error: string }

// Accepts what the web app accepts for a phone-reachable address: http(s), a host, a plain base path. The scheme and
// host are lower-cased and must be ASCII, so the address shown before signing in is exactly the one contacted.
export function normalizeServerURL(input: string): Parsed<string> {
  const trimmed = input.trim()
  if (!trimmed) return { error: 'Enter the address of your Constellarr server.' }
  const match = /^(https?):\/\/([\w.~%:[\]-]+)(\/[^?#\s]*)?$/i.exec(trimmed)
  if (!match) return { error: 'Enter a full address, for example http://192.168.1.10:8080.' }
  const [, scheme, host, path = ''] = match
  return { value: `${scheme.toLowerCase()}://${host.toLowerCase()}${path.replace(/\/+$/, '')}` }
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

// A pasted API token, or setup text, which may only name the server the person already confirmed.
export function parseToken(input: string, serverURL: string): Parsed<Connection> {
  const text = input.trim()
  if (!text.startsWith('{')) return { value: { serverURL, token: text } }
  const setup = parseSetup(text)
  if ('error' in setup || setup.value.serverURL === serverURL) return setup
  return { error: `This setup text is for ${setup.value.serverURL}. Change the server to that address first, or copy setup for ${serverURL}.` }
}

// The name this phone gives its token, shown with the account's devices in the web app; the server allows 64 characters.
export function deviceName(name: string | undefined, os: string) {
  const trimmed = name?.trim().slice(0, 64)
  return trimmed || (os === 'ios' ? 'iPhone' : 'Android phone')
}

// Codes are base32, so case and spacing typed by hand do not matter.
export const normalizeCode = (code: string) => code.replace(/[\s-]/g, '').toUpperCase()

// The link the web app's Connect a phone shows: constellarr://connect?server=<address>&code=<code>. Null when the
// screen was opened without one; a repeated parameter arrives as an array and makes the link unusable.
export function parseLink({ server, code }: Record<string, unknown>): Parsed<{ serverURL: string; code: string }> | null {
  if (server === undefined && code === undefined) return null
  const address = typeof server === 'string' ? normalizeServerURL(server) : null
  const pairing = typeof code === 'string' ? normalizeCode(code) : ''
  if (!address || 'error' in address || !pairing) return { error: 'This link is not a complete Connect a phone link. Show the code again in the web app, or enter the address below.' }
  return { value: { serverURL: address.value, code: pairing } }
}

const octet = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const ipv4 = new RegExp(`^${octet}\\.${octet}\\.${octet}\\.${octet}$`)

// Addresses that stay on the person's network or tailnet: private, loopback, CGNAT, unique-local, and link-local.
// Anything not recognised counts as public, so an unusual spelling costs a warning rather than a silent cleartext send.
function privateHost(host: string) {
  const v4 = ipv4.exec(host.replace(/^::ffff:/, ''))
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  return host === '::1' || /^f[cd][\da-f]{2}:/.test(host) || /^fe[89ab][\da-f]:/.test(host) || /\.(local|ts\.net)$/.test(host)
}

// True when signing in would send a password, code, or token unencrypted across the internet: http to a public host.
export function sendsInTheClear(serverURL: string) {
  const match = /^http:\/\/(?:\[([^\]]+)\]|([^:/]+))/.exec(serverURL)
  return match !== null && !privateHost((match[1] ?? match[2]).replace(/%.*$/, ''))
}
