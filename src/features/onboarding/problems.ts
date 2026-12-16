import { ApiError } from '@/api/client'
import { isJellyfinCleartext, jellyfinCleartextMessage } from '@/api/playback'

export type Way = 'local' | 'jellyfin' | 'code' | 'token'

// The server speaks in lower-case clauses; the screen shows sentences.
const sentence = (text: string) => {
  const trimmed = text.trim()
  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}${/[.!?]$/.test(trimmed) ? '' : '.'}`
}

const unreachable = 'Constellarr could not be reached at this address. Check the address and that this phone is on the same network or VPN as the server.'

// Why checking an address failed, and what to do about it.
export function addressProblem(error: unknown) {
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again.'
  if (error.kind === 'network') return unreachable
  if (error.kind === 'redirected') return error.message
  if (error.kind === 'notFound') return 'This address answers, but not as Constellarr. Check the port and any base path, such as /constellarr.'
  if (error.kind === 'rateLimited') return 'The server is refusing requests for now. Wait a few minutes, then try again.'
  return `The server could not answer: ${sentence(error.message)} Try again in a moment.`
}

// Why signing in, pairing, or using a token failed, and what to do next.
export function signInProblem(error: unknown, way: Way) {
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again.'
  if (isJellyfinCleartext(error)) return jellyfinCleartextMessage
  switch (error.kind) {
    case 'network':
    case 'notFound':
      return addressProblem(error)
    case 'rateLimited':
      return 'Too many attempts. Wait a few minutes, then try again.'
    case 'unauthorized':
      return way === 'token' ? 'The server did not accept that token. Create a new one in the web app, or sign in instead.' : sentence(error.message)
    case 'invalid':
      if (error.status !== 400) return sentence(error.message)
      if (way === 'local') return 'The name or password is incorrect. Check both and try again.'
      if (way === 'code') return 'That code has expired, was already used, or was mistyped. Show a new code in the web app under Settings → Connect a phone.'
      return sentence(error.message)
    default:
      return sentence(error.message)
  }
}
