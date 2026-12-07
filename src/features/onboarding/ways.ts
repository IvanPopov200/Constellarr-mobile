import type { Way } from '@/features/onboarding/problems'

// How the person may sign in. A Connect a phone link can only pair, so a link never collects a password or token.
export function signInWays(jellyfin: boolean, linked: boolean): Way[] {
  if (linked) return ['code']
  return ['local', ...(jellyfin ? (['jellyfin'] as const) : []), 'code', 'token']
}
