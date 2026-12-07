import { deviceName, normalizeCode, normalizeServerURL, parseLink, parseSetup, parseToken, sendsInTheClear } from '@/session/setup'

describe('normalizeServerURL', () => {
  it('keeps the host and base path and drops trailing slashes', () => {
    expect(normalizeServerURL(' HTTP://192.168.1.10:8080/constellarr// ')).toEqual({ value: 'http://192.168.1.10:8080/constellarr' })
  })

  it('lower-cases the host, so the address confirmed is the one contacted', () => {
    expect(normalizeServerURL('https://NAS.Example.com/Media')).toEqual({ value: 'https://nas.example.com/Media' })
    expect(normalizeServerURL('http://[FD12::1]:8080')).toEqual({ value: 'http://[fd12::1]:8080' })
  })

  it('accepts escapes that are not separators or dot segments once decoded, and shows the one spelling it sends', () => {
    expect(normalizeServerURL('http://nas/Media%20Archive')).toEqual({ value: 'http://nas/Media%20Archive' })
    expect(normalizeServerURL('http://nas/media%2Earchive')).toEqual({ value: 'http://nas/media.archive' })
    expect(normalizeServerURL('http://nas/caf%c3%a9/media')).toEqual({ value: 'http://nas/caf%C3%A9/media' })
    expect(normalizeServerURL('http://nas/café/"x"')).toEqual({ value: 'http://nas/caf%C3%A9/%22x%22' })
    expect(normalizeServerURL('http://nas/a.b/..c')).toEqual({ value: 'http://nas/a.b/..c' })
  })

  // A proxy may route an escaped reserved character apart from the raw one, so only unreserved escapes are decoded.
  it('decodes escapes of unreserved characters only, and keeps every other escape in upper case', () => {
    expect(normalizeServerURL('http://nas/%41%7e%2d%5F%30')).toEqual({ value: 'http://nas/A~-_0' })
    expect(normalizeServerURL('http://nas/media%3barchive')).toEqual({ value: 'http://nas/media%3Barchive' })
    expect(normalizeServerURL('http://nas/media;archive')).toEqual({ value: 'http://nas/media;archive' })
    expect(normalizeServerURL('http://nas/a%40b%25c%3A%2b')).toEqual({ value: 'http://nas/a%40b%25c%3A%2B' })
    expect(normalizeServerURL('http://nas/[x]^`{|}')).toEqual({ value: 'http://nas/%5Bx%5D%5E%60%7B%7C%7D' })
  })

  // Android removes dot segments and refuses a zone id before contacting, so neither could be the address shown.
  it.each(['http://[FE80::1%25en0]:8080/', 'http://nas/Media/%2e%2e', 'http://nas/Media/.%2E', 'http://nas/Media/..', 'http://nas/old/../media', 'http://nas/./Media', 'http://nas/a//b', 'http://nas/a%2Fb', 'http://nas/a%5cb', 'http://nas/a%00', 'http://nas/a%1F', 'http://nas/a%7f', 'http://nas/a%zz', 'http://nas/a%', 'http://nas/a%FF', 'http://nas/a\u0001b', 'http://nas/a\\b', 'http://nas/\ud800'])(
    'refuses %j, which the HTTP stack would rewrite or refuse',
    (input) => {
      expect(normalizeServerURL(input)).toHaveProperty('error')
    },
  )

  it.each(['', '192.168.1.10:8080', 'ftp://nas', 'http://user:pw@nas', 'http://nas/?x=1', 'http://nas/#top', 'http://exаmple.com', 'http://nas server', 'http://10.0.0.1%2e.attacker.example', 'http://nas%2fx', 'http://[fe80::1%en0]', 'http://[1:2:3]', 'http://[::1::2]', 'http://nas:0', 'http://nas:70000', 'http://nas\\@evil.example'])('refuses %j', (input) => {
    expect(normalizeServerURL(input)).toHaveProperty('error')
  })
})

describe('parseSetup', () => {
  it('reads the setup text the web app copies', () => {
    expect(parseSetup('{"version":1,"serverURL":"http://nas:8080/","token":"ctlr_abc"}')).toEqual({ value: { serverURL: 'http://nas:8080', token: 'ctlr_abc' } })
  })

  it.each(['not json', '{"version":2,"serverURL":"http://nas","token":"ctlr_abc"}', '{"version":1,"serverURL":"http://nas","token":""}', '{"version":1,"serverURL":"nas","token":"ctlr_abc"}'])('refuses %j', (input) => {
    expect(parseSetup(input)).toHaveProperty('error')
  })
})

describe('deviceName', () => {
  it('uses the name the phone gives itself, within the server’s 64 characters', () => {
    expect(deviceName('  Ivan’s Pixel ', 'android')).toBe('Ivan’s Pixel')
    expect(deviceName('x'.repeat(80), 'ios')).toHaveLength(64)
  })

  it.each([
    [undefined, 'ios', 'iPhone'],
    ['  ', 'android', 'Android phone'],
  ])('falls back when the phone has no name (%j on %s)', (name, os, expected) => {
    expect(deviceName(name, os)).toBe(expected)
  })
})

describe('normalizeCode', () => {
  it('ignores spacing, dashes, and case typed by hand', () => {
    expect(normalizeCode(' abcd-ef23 45 ')).toBe('ABCDEF2345')
  })
})

describe('parseToken', () => {
  it('uses a bare token with the confirmed server', () => {
    expect(parseToken(' ctlr_abc ', 'http://nas:8080')).toEqual({ value: { serverURL: 'http://nas:8080', token: 'ctlr_abc' } })
  })

  it('accepts setup text for the confirmed server', () => {
    expect(parseToken('{"version":1,"serverURL":"HTTP://nas:8080/","token":"ctlr_abc"}', 'http://nas:8080')).toEqual({ value: { serverURL: 'http://nas:8080', token: 'ctlr_abc' } })
  })

  it('refuses setup text that would send the token to another server', () => {
    expect(parseToken('{"version":1,"serverURL":"https://elsewhere.example","token":"ctlr_abc"}', 'http://nas:8080')).toEqual({ error: expect.stringContaining('https://elsewhere.example') })
  })
})

describe('parseLink', () => {
  it('reads the server and code from a Connect a phone link', () => {
    expect(parseLink({ server: 'https://NAS.example.com/', code: 'abcd-ef23' })).toEqual({ value: { serverURL: 'https://nas.example.com', code: 'ABCDEF23' } })
  })

  it('is absent when the screen was opened without a link', () => {
    expect(parseLink({})).toBeNull()
  })

  it.each([
    { server: ['http://nas', 'http://evil'], code: 'ABCD' },
    { server: 'http://nas', code: ['ABCD', 'EFGH'] },
    { server: 'http://nas' },
    { code: 'ABCD' },
    { server: 'nas', code: 'ABCD' },
    { server: 'http://nas', code: ' - ' },
  ])('refuses an incomplete or repeated link %j without throwing', (params) => {
    expect(parseLink(params)).toHaveProperty('error')
  })
})

describe('sendsInTheClear', () => {
  it.each([
    'https://media.example.com',
    'http://10.0.0.5:8080',
    'http://172.16.0.1',
    'http://172.31.255.255',
    'http://192.168.1.10:8080/constellarr',
    'http://127.0.0.1:8080',
    'http://100.64.0.1',
    'http://100.127.255.255',
    'http://[::1]:8080',
    'http://[fd12:3456::1]',
    'http://[fc00::1]',
    'http://[febf::1]',
    'http://[::ffff:192.168.1.10]',
    'http://nas.local:8080',
    'http://nas.tailnet-1234.ts.net',
    'http://nas.local.',
    'http://localhost:8080',
    'http://[0:0:0:0:0:0:0:1]',
    'http://[0000::0001]',
    'http://[::ffff:c0a8:10a]',
    'http://[::FFFF:0A00:0001]:8080',
  ])('lets %s sign in without a warning', (url) => {
    expect(sendsInTheClear(url)).toBe(false)
  })

  it.each([
    'http://media.example.com',
    'http://8.8.8.8',
    'http://172.15.0.1',
    'http://172.32.0.1',
    'http://100.63.255.255',
    'http://100.128.0.1',
    'http://192.169.1.1',
    'http://010.0.0.1',
    'http://167772161',
    'http://[2001:db8::1]',
    'http://[fc::1]',
    'http://[fec0::1]',
    'http://[::ffff:8.8.8.8]',
    'http://nas.local.example.com',
    'http://ts.net.example.com',
    'http://local',
    'http://10.0.0.1%2e.attacker.example',
    'http://192.168.1.1%25.attacker.example',
    'http://[2001:db8::1%25.local]',
    'http://[fe80::1%25en0]:8080',
    'http://[::ffff:808:808]',
    'http://[::2]',
    'http://nas\\@evil.example',
    'HTTP://8.8.8.8',
  ])('warns before sending credentials to %s', (url) => {
    expect(sendsInTheClear(url)).toBe(true)
  })

  it('classifies a full stream URL by its host alone', () => {
    expect(sendsInTheClear('http://192.168.1.10:8080/api/v1/stream/7?token=x')).toBe(false)
    expect(sendsInTheClear('http://media.example.com/api/v1/stream/7?token=x')).toBe(true)
  })
})
