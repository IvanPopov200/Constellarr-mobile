import { normalizeServerURL, parseSetup } from '@/session/setup'

describe('normalizeServerURL', () => {
  it('keeps the host and base path and drops trailing slashes', () => {
    expect(normalizeServerURL(' HTTP://192.168.1.10:8080/constellarr// ')).toEqual({ value: 'http://192.168.1.10:8080/constellarr' })
  })

  it.each(['', '192.168.1.10:8080', 'ftp://nas', 'http://user:pw@nas', 'http://nas/?x=1', 'http://nas/#top'])('refuses %j', (input) => {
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
