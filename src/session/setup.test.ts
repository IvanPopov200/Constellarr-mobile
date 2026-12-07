import { deviceName, normalizeCode, normalizeServerURL, parseLink, parseSetup, parseToken, sendsInTheClear } from '@/session/setup'

describe('normalizeServerURL', () => {
  it('keeps the host and base path and drops trailing slashes', () => {
    expect(normalizeServerURL(' HTTP://192.168.1.10:8080/constellarr// ')).toEqual({ value: 'http://192.168.1.10:8080/constellarr' })
  })

  it('lower-cases the host, so the address confirmed is the one contacted', () => {
    expect(normalizeServerURL('https://NAS.Example.com/Media')).toEqual({ value: 'https://nas.example.com/Media' })
    expect(normalizeServerURL('http://[FD12::1]:8080')).toEqual({ value: 'http://[fd12::1]:8080' })
  })

  it.each(['', '192.168.1.10:8080', 'ftp://nas', 'http://user:pw@nas', 'http://nas/?x=1', 'http://nas/#top', 'http://exаmple.com', 'http://nas server'])('refuses %j', (input) => {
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
    'http://[fe80::1%25en0]:8080',
    'http://[febf::1]',
    'http://[::ffff:192.168.1.10]',
    'http://nas.local:8080',
    'http://nas.tailnet-1234.ts.net',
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
  ])('warns before sending credentials to %s', (url) => {
    expect(sendsInTheClear(url)).toBe(true)
  })
})
