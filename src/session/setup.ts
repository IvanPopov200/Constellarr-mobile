import type { Connection } from '@/api/client'

export type Parsed<T> = { value: T } | { error: string }

// scheme://host[:port] and what follows: a host name, an IPv4 address, or a bracketed IPv6 address without a zone id,
// which Android's HTTP stack refuses. One parse serves the address shown, the one contacted, and the cleartext check.
const authority = /^(https?):\/\/(?:\[([\da-f:.]+)\]|([\w-]+(?:\.[\w-]+)*\.?))(?::(\d{1,5}))?(?=[/?#]|$)(.*)$/i

// A path character sent as written; any other is shown and sent percent-encoded, as UTF-8.
const unescaped = /^[\w\-.~!$&'()*+,;=:@]$/

// RFC 3986 §6.2.2: an escape of an unreserved character is that character; any other escape keeps its meaning, so it
// stays an escape, in upper case. A proxy may route /a%3Bb and /a;b apart, and the token must reach the route entered.
function canonicalPart(part: string) {
  if (!part.startsWith('%')) return [...part].map((char) => (unescaped.test(char) ? char : encodeURIComponent(char))).join('')
  const char = String.fromCharCode(parseInt(part.slice(1), 16))
  return /^[\w\-.~]$/.test(char) ? char : part.toUpperCase()
}

// The server's base path in one canonical spelling, or undefined when it is not plain, as the web app's Connect a phone
// checks it: each segment, once decoded, must be non-empty, not . or .., and free of separators and control characters,
// which Android would rewrite or the server would read differently after the address was shown.
function canonicalPath(path: string) {
  try {
    return path
      .split('/')
      .slice(1)
      .map((segment) => {
        const text = decodeURIComponent(segment)
        if (!text || text === '.' || text === '..' || /[/\\\u0000-\u001f\u007f]/.test(text)) throw new Error('not plain')
        return `/${segment.replace(/%[\da-f]{2}|[^%]+/gi, canonicalPart)}`
      })
      .join('')
  } catch {
    return undefined
  }
}

function parseAuthority(url: string) {
  const match = authority.exec(url)
  if (!match) return null
  const [, scheme, v6, name, port, rest] = match
  if ((v6 && !ipv6Groups(v6)) || (port && !(Number(port) >= 1 && Number(port) <= 65535))) return null
  const host = v6 ? `[${v6.toLowerCase()}]` : name.toLowerCase()
  return { scheme: scheme.toLowerCase(), host, v6: v6?.toLowerCase(), name: name?.toLowerCase(), port, rest }
}

// Accepts what the web app accepts for a phone-reachable address: http(s), a host, a plain base path. The scheme and
// host are lower-cased and must be ASCII, so the address shown before signing in is exactly the one contacted.
export function normalizeServerURL(input: string): Parsed<string> {
  const trimmed = input.trim()
  if (!trimmed) return { error: 'Enter the address of your Constellarr server.' }
  const parsed = parseAuthority(trimmed)
  if (!parsed || !/^(\/[^?#\s]*)?$/.test(parsed.rest)) return { error: 'Enter a full address, for example http://192.168.1.10:8080.' }
  const path = canonicalPath(parsed.rest.replace(/\/+$/, ''))
  if (path === undefined) return { error: 'Use the address with a plain base path, such as /constellarr, without . or .. parts or encoded separators like %2F.' }
  return { value: `${parsed.scheme}://${parsed.host}${parsed.port ? `:${parsed.port}` : ''}${path}` }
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

// The eight 16-bit groups of an IPv6 address, a trailing dotted quad included; null when it is not one.
function ipv6Groups(text: string) {
  const quad = /^(.*:)(\d+\.[\d.]+)$/.exec(text)
  const v4 = quad && ipv4.exec(quad[2])
  if (quad && !v4) return null
  const [a, b, c, d] = v4 ? v4.slice(1).map(Number) : []
  const halves = (v4 ? `${quad![1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}` : text).split('::')
  if (halves.length > 2) return null
  const [head, tail] = halves.map((half) => (half ? half.split(':') : []))
  const missing = 8 - head.length - (tail?.length ?? 0)
  if (tail ? missing < 1 : missing !== 0) return null
  const groups = [...head, ...Array<string>(tail ? missing : 0).fill('0'), ...(tail ?? [])]
  return groups.every((group) => /^[\da-f]{1,4}$/i.test(group)) ? groups.map((group) => parseInt(group, 16)) : null
}

const privateV4 = ([a, b]: number[]) => a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)

// Addresses that stay on the person's phone, network, or tailnet: loopback, private, CGNAT, unique-local, link-local,
// .local, and .ts.net. Anything not recognised counts as public, so an unusual spelling costs a warning, not a silent send.
function privateHost({ v6, name }: { v6?: string; name?: string }) {
  if (v6) {
    const g = ipv6Groups(v6)!
    const zeros = (count: number) => g.slice(0, count).every((group) => group === 0)
    if (zeros(5) && g[5] === 0xffff) return privateV4([g[6] >> 8, g[6] & 255])
    return (zeros(7) && g[7] === 1) || (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80
  }
  const host = name!.replace(/\.$/, '')
  const v4 = ipv4.exec(host)
  return v4 ? privateV4(v4.slice(1).map(Number)) : host === 'localhost' || /\.(local|ts\.net)$/.test(host)
}

// True when signing in would send a password, code, or token unencrypted across the internet: http to a public host.
// An http address this cannot parse counts as public.
export function sendsInTheClear(serverURL: string) {
  if (!/^http:/i.test(serverURL)) return false
  const parsed = parseAuthority(serverURL)
  return !parsed || !privateHost(parsed)
}
