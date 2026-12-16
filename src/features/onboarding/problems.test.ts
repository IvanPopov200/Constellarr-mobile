import { ApiError } from '@/api/client'
import { addressProblem, signInProblem } from '@/features/onboarding/problems'

describe('addressProblem', () => {
  it('tells an unreachable server from an address that is not Constellarr', () => {
    expect(addressProblem(new ApiError('network', 'x'))).toMatch(/could not be reached/)
    expect(addressProblem(new ApiError('notFound', 'x', 404))).toMatch(/not as Constellarr/)
  })
})

describe('signInProblem', () => {
  it('says what to do after a wrong password', () => {
    expect(signInProblem(new ApiError('invalid', 'the name or password is incorrect', 400), 'local')).toBe('The name or password is incorrect. Check both and try again.')
  })

  it('points an expired or used code back to the web app', () => {
    expect(signInProblem(new ApiError('invalid', 'this pairing code is used, expired, or unknown; show a new code on the server', 400), 'code')).toMatch(/Show a new code in the web app/)
  })

  it('asks the person to wait when rate limited, whatever the way', () => {
    for (const way of ['local', 'jellyfin', 'code', 'token'] as const) {
      expect(signInProblem(new ApiError('rateLimited', 'too many attempts; try again later', 429), way)).toMatch(/^Too many attempts. Wait/)
    }
  })

  it('shows the server’s Jellyfin and disabled-account reasons as sentences', () => {
    expect(signInProblem(new ApiError('invalid', 'the Jellyfin name or password is incorrect', 400), 'jellyfin')).toBe('The Jellyfin name or password is incorrect.')
    expect(signInProblem(new ApiError('server', 'Jellyfin could not be reached; try again later or sign in with a Constellarr account', 502), 'jellyfin')).toBe(
      'Jellyfin could not be reached; try again later or sign in with a Constellarr account.',
    )
    expect(signInProblem(new ApiError('forbidden', 'your Constellarr account is disabled; ask an administrator to enable it', 403), 'local')).toMatch(/^Your Constellarr account is disabled/)
  })

  it('says when a linked address is not a Constellarr server', () => {
    expect(signInProblem(new ApiError('notFound', 'The server answered 404.', 404), 'code')).toMatch(/not as Constellarr/)
  })

  it('sends a refused token back to the web app', () => {
    expect(signInProblem(new ApiError('unauthorized', 'authentication required', 401), 'token')).toMatch(/did not accept that token/)
  })
})

describe('a forwarding address', () => {
  it('says where it forwards instead of blaming the password', () => {
    const forwarded = new ApiError('redirected', 'This server address forwards to https://nas.example.com, which the app does not follow. Connect with that address instead.', 308)
    expect(addressProblem(forwarded)).toBe(forwarded.message)
    expect(signInProblem(forwarded, 'local')).toBe(forwarded.message)
  })
})

it('keeps actionable server conflicts visible during unified sign-in', () => {
  expect(signInProblem(new ApiError('invalid', 'link this user in Users & access', 409), 'local')).toMatch(/Users & access/)
  expect(signInProblem(new ApiError('invalid', 'server details', 409, { code: 'jellyfin_cleartext' }), 'local')).toMatch(/HTTPS/)
})
