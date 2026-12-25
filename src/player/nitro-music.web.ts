import type { MusicEngine } from '@/player/music-engine'

// The browser build only exists to look at screens during development; it cannot play music.
const nothing = async () => {}

export const musicEngine: MusicEngine = {
  load: nothing,
  insert: nothing,
  remove: nothing,
  arrange: nothing,
  replaceSources: nothing,
  setVolumes: nothing,
  setFavourites: nothing,
  clear: nothing,
  play: nothing,
  pause: nothing,
  seek: nothing,
  next: nothing,
  previous: nothing,
  skipTo: nothing,
  setRepeat: nothing,
  subscribe: () => () => {},
}
