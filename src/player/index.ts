import type { PlaybackEngine } from '@/player/engine'
import { VlcEngine } from '@/player/vlc-engine'

export type { EngineHandle, EngineProps, PlaybackEngine, PlayerTrack, PlayerTracks } from '@/player/engine'

export { MusicProvider, useMusic, useMusicProgress, useMusicQueued, type MusicProgress, type MusicSnapshot, type QueueEntry, type Song, type Songs } from '@/player/music'
export { useAccount, useFavourite, useFavouriteItems, useFavouriteMarks, useToggleFavourite } from '@/player/favourites'
export { useRecentlyPlayed } from '@/player/recent'
export { playerHref } from '@/player/route'

export const Engine: PlaybackEngine = VlcEngine
