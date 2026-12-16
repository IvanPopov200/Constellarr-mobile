import { signInWays } from '@/features/onboarding/ways'

describe('signInWays', () => {
  it('offers only pairing after a Connect a phone link, whatever the server allows', () => {
    expect(signInWays(true, true)).toEqual(['code'])
  })

  it('offers a separate Jellyfin sign-in only on legacy servers', () => {
    expect(signInWays(false, false)).toEqual(['local', 'code', 'token'])
    expect(signInWays(true, false)).toEqual(['local', 'jellyfin', 'code', 'token'])
  })
})
