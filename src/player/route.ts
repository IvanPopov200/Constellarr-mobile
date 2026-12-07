import type { PlaybackTarget } from '@/api/playback'

// The player's route carries ids only; the stream is resolved inside the player, so no token ever passes through a link.
export const playerHref = (target: PlaybackTarget) =>
  ({
    pathname: '/player',
    params: target.kind === 'movie' ? { kind: 'movie', id: target.id } : { kind: 'episode', id: target.seriesId, episode: target.episodeId },
  }) as const

type Params = Record<string, string | string[] | undefined>

export function targetFromParams({ kind, id, episode }: Params): PlaybackTarget | null {
  if (typeof id !== 'string' || !id) return null
  if (kind === 'movie') return { kind, id }
  return kind === 'episode' && typeof episode === 'string' && episode ? { kind, seriesId: id, episodeId: episode } : null
}
