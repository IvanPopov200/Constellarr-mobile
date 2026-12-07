import type { PlaybackEngine } from '@/player/engine'
import { VlcEngine } from '@/player/vlc-engine'

export type { EngineHandle, EngineProps, PlaybackEngine, PlayerTrack, PlayerTracks } from '@/player/engine'

export { playerHref } from '@/player/route'

export const Engine: PlaybackEngine = VlcEngine
