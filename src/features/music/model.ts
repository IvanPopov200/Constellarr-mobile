import type { QueueEntry } from '@/player/music-queue'

// Our bar shows while something is queued, but not over the keyboard, nor where iOS shows its accessory instead.
export const barShown = ({ queued, keyboard, accessory }: { queued: boolean; keyboard: boolean; accessory: boolean }) => queued && !keyboard && !accessory

// What the phone plays: the file as it is, or what Jellyfin converts it to, as audioSource asks for it.
export function formatNote({ format, lossless, converted }: Pick<QueueEntry, 'format' | 'lossless' | 'converted'>) {
  const name = format.toUpperCase()
  if (!converted) return lossless ? `${name} · Lossless` : name
  return `${name} · Jellyfin converts it to ${lossless ? 'FLAC for this phone, without loss' : 'AAC for this phone'}`
}

// Clearing asks first only when it would throw away more than a few songs.
export const clearAsks = (count: number) => count > 5
