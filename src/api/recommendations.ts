import { ApiError, type ApiClient } from '@/api/client'
import type { TitleType } from '@/api/discovery'
import { list } from '@/api/movies'
import type { MediaRequest } from '@/api/requests'

export type Scope = 'explore' | 'music'

export type Candidate = {
  title: string
  mediaType: TitleType | 'music'
  year: number
  artist?: string
  reason: string
  provider?: string
  providerId: string
  tmdbId?: number
  poster: string
  backdrop?: string
  rating?: number
  genres?: string[]
  verified: boolean
  accepted: boolean
  dismissed?: boolean
}

export type Recommendation = {
  id: string
  createdAt?: string
  candidates: Candidate[]
}

export type TailoredView = {
  recommendation: Recommendation | null
  signals: string[]
  refreshing: boolean
  aiConfigured: boolean
}

export type AcceptPickResult = {
  request?: MediaRequest
  recommendation?: Recommendation
}

export type TonightInput = {
  mood?: string
  maxMins?: number
  prompt?: string
  mediaType?: TitleType | 'any'
}

export type TonightPick = {
  libraryId: string
  mediaType: TitleType
  title: string
  year?: number
  runtime?: number
  rating?: number
  genres?: string[]
  poster: string
  reason: string
}

export type TonightResult = {
  picks: TonightPick[]
  unwatchedOnly: boolean
  poolSize: number
}

const normalizeRecommendation = (rec: Partial<Recommendation> | null | undefined): Recommendation | null =>
  rec?.id ? { id: rec.id, createdAt: rec.createdAt, candidates: list(rec.candidates) } : null

const normalizeView = (raw: Partial<TailoredView> | null | undefined): TailoredView => ({
  recommendation: normalizeRecommendation(raw?.recommendation),
  signals: list(raw?.signals).filter(Boolean),
  refreshing: Boolean(raw?.refreshing),
  aiConfigured: Boolean(raw?.aiConfigured),
})

// Earlier servers have neither personalized picks nor a capability endpoint.
async function optional<T>(load: Promise<T>) {
  try {
    return await load
  } catch (error) {
    if (error instanceof ApiError && error.kind === 'notFound') return null
    throw error
  }
}

const scopePath = (scope: Scope) => (scope === 'explore' ? '/explore/tailored' : '/music/recommendations')

export const recommendations = async (client: ApiClient, scope: Scope, signal?: AbortSignal): Promise<TailoredView | null> => {
  const raw = await optional(client.get<Partial<TailoredView>>(scopePath(scope), { signal }))
  return raw ? normalizeView(raw) : null
}

export const refreshRecommendations = async (client: ApiClient, scope: Scope): Promise<TailoredView> =>
  normalizeView(await client.post<Partial<TailoredView>>(`${scopePath(scope)}/refresh`, {}))

// The accept and dismiss endpoints take the original array index, including any candidates the UI omits.
export function visiblePicks(view: TailoredView, scope: Scope) {
  if (!view.aiConfigured) return []
  return list(view.recommendation?.candidates)
    .map((candidate, index) => ({ candidate, index }))
    .filter(
      ({ candidate }) =>
        candidate.verified &&
        Boolean(candidate.providerId) &&
        !candidate.accepted &&
        !candidate.dismissed &&
        (scope === 'music' ? candidate.mediaType === 'music' : candidate.mediaType === 'movie' || candidate.mediaType === 'tv'),
    )
}

export const candidatePoster = (candidate: Pick<Candidate, 'poster' | 'provider' | 'providerId'>) =>
  candidate.poster || (candidate.provider === 'omdb' && candidate.providerId ? `/api/v1/movie-poster?imdbId=${encodeURIComponent(candidate.providerId)}` : '')

export const requestPick = async (client: ApiClient, recommendation: string, index: number): Promise<AcceptPickResult> => {
  const result = await client.post<{ request?: MediaRequest; recommendation?: Partial<Recommendation> }>(
    `/recommendations/${encodeURIComponent(recommendation)}/accept`,
    { action: 'request', candidate: index },
  )
  return {
    request: result?.request,
    recommendation: normalizeRecommendation(result?.recommendation) ?? undefined,
  }
}

export const dismissPick = async (client: ApiClient, recommendation: string, index: number): Promise<Recommendation | null> =>
  normalizeRecommendation(await client.post<Partial<Recommendation>>(`/recommendations/${encodeURIComponent(recommendation)}/dismiss`, { candidate: index }))

export const tonightAvailable = async (client: ApiClient, signal?: AbortSignal) =>
  (await optional(client.get<{ configured: boolean }>('/ai/status', { signal })))?.configured === true

export async function watchTonight(client: ApiClient, input: TonightInput, signal?: AbortSignal): Promise<TonightResult> {
  const body: TonightInput = {}
  const mood = input.mood?.trim()
  const prompt = input.prompt?.trim()
  if (mood) body.mood = mood
  if (prompt) body.prompt = prompt
  if (input.maxMins && input.maxMins > 0) body.maxMins = input.maxMins
  if (input.mediaType && input.mediaType !== 'any') body.mediaType = input.mediaType
  const result = await client.post<Partial<TonightResult>>('/home/watch-tonight', body, { signal })
  return {
    picks: list(result?.picks).filter((pick) => Boolean(pick.libraryId) && (pick.mediaType === 'movie' || pick.mediaType === 'tv')),
    unwatchedOnly: Boolean(result?.unwatchedOnly),
    poolSize: result?.poolSize ?? 0,
  }
}
