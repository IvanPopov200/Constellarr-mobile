// The one seam between the music queue and whatever plays it. Seconds everywhere; the engine converts.
// Unlike the video Engine this is one app-wide object, not a component: music outlives every screen.
// Nothing outside src/player may import a player library, so replacing the engine touches one file.

export type MusicTrack = {
  // Unique per place in the queue, so the same song can be queued twice.
  id: string
  title: string
  artist: string
  album: string
  // 0 means not known.
  duration: number
  // Carries an access token: never log it, never put it in an error or a link.
  source: string
  // The original file's format, such as flac; left out for a conversion. Unknown, the engine checks more than it needs.
  format?: string
  // The share of full volume, 0 to 1, that levels this song with the others; left out, it plays unchanged.
  volume?: number
  // Loaded by the system for the lock screen, so it must open without a token.
  artworkURL?: string
}

// idle: nothing queued. ended: the last track played to its end and the queue is still there.
export type MusicState = 'idle' | 'buffering' | 'playing' | 'paused' | 'ended'

export type RepeatMode = 'off' | 'all' | 'one'

export type MusicEvents = {
  // The engine moved to another place in the queue, by itself or when asked; null when the queue was cleared.
  onTrack?: (id: string | null) => void
  onState?: (state: MusicState) => void
  // Someone wants silence outside the app, also while nothing plays: the lock screen, unplugged headphones, a call. Like pause,
  // it takes back every play asked for before it.
  onSilenced?: () => void
  // sought: the position moved because someone sought, not by playing.
  onProgress?: (position: number, duration: number, sought?: boolean) => void
  // A song that could not play: the current one or one still ahead, once per song until its source is replaced, it is
  // skipped to, or a queue loads. The engine goes on by itself to the next song that plays and stops as paused after three
  // failures in a row of the song it was on; it never stays playing without progress. The message names no address.
  onError?: (id: string, message: string) => void
  // The favourite button on the lock screen or notification was pressed for a track; on is what the person asked for.
  onFavourite?: (id: string, on: boolean) => void
}

// A call rejects with this when the engine's queue is gone or unknown, as when the library stopped answering; the engine is
// then empty and has said so with onTrack(null). Any other rejection leaves the queue as it was.
export class QueueLostError extends Error {
  constructor() {
    super('The music engine lost its queue.')
  }
}

export type MusicEngine = {
  // Replaces the queue and starts at index, position seconds in.
  load: (tracks: MusicTrack[], options?: { index?: number; position?: number; paused?: boolean }) => Promise<void>
  // None of these four interrupts the current track, unless it is the one removed.
  insert: (tracks: MusicTrack[], index: number) => Promise<void>
  remove: (ids: string[]) => Promise<void>
  // Every queued id in its new order, which serves dragging, shuffling, and going back to the original order.
  arrange: (ids: string[]) => Promise<void>
  // New addresses for queued tracks, after a sign-in expired. Playing a failed song again is skipTo's.
  replaceSources: (sources: Record<string, string>) => Promise<void>
  // New volumes for queued tracks, as their loudness arrives or the queue around them changes. Each track takes its volume as
  // it starts; the current one fades to a new one instead of jumping.
  setVolumes: (volumes: Record<string, number>) => Promise<void>
  // Whether the lock screen and notification show queued tracks as favourites; tracks start as not.
  setFavourites: (favourites: Record<string, boolean>) => Promise<void>
  // Stops, empties the queue, leaves the lock screen, and removes what the engine keeps on disk.
  clear: () => Promise<void>
  play: () => Promise<void>
  pause: () => Promise<void>
  seek: (seconds: number) => Promise<void>
  next: () => Promise<void>
  // The start of the current track when it has played a few seconds, else the track before it.
  previous: () => Promise<void>
  skipTo: (id: string) => Promise<void>
  setRepeat: (mode: RepeatMode) => Promise<void>
  subscribe: (events: MusicEvents) => () => void
}
