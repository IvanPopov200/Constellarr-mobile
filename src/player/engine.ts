import type { ComponentType, Ref } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

// The one seam between the player screen and whatever decodes video. Seconds everywhere; the engine converts.
// Nothing outside src/player may import a player library, so replacing the engine touches one file.

export type PlayerTrack = { id: number; label: string; language: string; selected: boolean }

export type PlayerTracks = { audio: PlayerTrack[]; subtitles: PlayerTrack[] }

export type EngineHandle = {
  seek: (seconds: number) => void
  // Rejects when the system refuses, even on a device that supports it.
  enterPictureInPicture: () => Promise<void>
}

export type EngineProps = {
  ref?: Ref<EngineHandle>
  style?: StyleProp<ViewStyle>
  // Carries an access token: never log it, never put it in an error or a link.
  source: string
  // Applied once when the media loads; changing it later does nothing.
  startPosition?: number
  paused: boolean
  rate?: number
  fit?: 'contain' | 'cover'
  // Left undefined, the engine keeps the file's own default track.
  audioTrack?: number
  subtitleTrack?: number | 'off'
  externalSubtitles?: { uri: string; selected?: boolean }[]
  // Shown on the lock screen and in system media controls.
  metadata?: { title: string; subtitle?: string; artworkURL?: string }
  // May fire more than once as the container reveals its length; 0 means not known yet.
  onDuration?: (seconds: number) => void
  onTracks?: (tracks: PlayerTracks) => void
  onProgress?: (seconds: number) => void
  onPlayingChange?: (playing: boolean) => void
  onBuffering?: (buffering: boolean) => void
  // A stop without an error: the end of the media, or a stream that dropped, which libVLC does not tell apart. After onError it never fires.
  onEnded?: () => void
  // The message names no address, so it is safe to show and log.
  onError?: (message: string) => void
}

// The screen hides Picture in Picture where the device has none.
export type PlaybackEngine = ComponentType<EngineProps> & { supportsPictureInPicture: () => boolean }
