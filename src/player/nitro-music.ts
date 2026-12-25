import type { MusicEngine } from '@/player/music-engine'

// A stand-in that plays nothing, so the queue type-checks until the real engine lands.
const idle = async () => undefined

export const musicEngine: MusicEngine = {
  load: idle,
  insert: idle,
  remove: idle,
  arrange: idle,
  replaceSources: idle,
  clear: idle,
  play: idle,
  pause: idle,
  seek: idle,
  next: idle,
  previous: idle,
  skipTo: idle,
  setRepeat: idle,
  subscribe: () => () => undefined,
}
