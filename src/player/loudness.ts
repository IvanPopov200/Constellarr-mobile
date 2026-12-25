import type { AudioItem } from '@/api/jellyfin'

// Jellyfin's gains bring a song or album to -18 LUFS, and the engine can only turn down. Aiming 4 dB higher, at the -14 LUFS
// most streaming services level to, turns down only music mastered louder than that, which is most of it since the 1990s, so
// ordinary albums meet at one level without everything going quiet. Music quieter than -14 LUFS, such as classical and older
// masters, plays at full volume: as loud as the phone can play it, and still that much quieter than the rest.
const reference = 4

const volume = (gain: number | undefined) => (gain === undefined ? undefined : Math.min(1, 10 ** ((gain + reference) / 20)))

type Queued = { id: string; itemId: string; albumId: string }

// A song beside its own album's songs in an unshuffled queue takes the album's gain, so the album keeps its quiet and loud
// passages and the volume never changes inside it; in a shuffled or mixed queue a song takes its own. A song without a
// measurement, or not fetched yet, has no volume and plays unchanged.
export const volumes = (queue: Queued[], shuffle: boolean, items: Map<string, AudioItem>) =>
  Object.fromEntries(
    queue.map((entry, i) => {
      const song = items.get(entry.itemId)
      const amongAlbum = !shuffle && [queue[i - 1], queue[i + 1]].some((other) => other?.albumId === entry.albumId)
      const album = amongAlbum && song?.AlbumId ? items.get(song.AlbumId)?.NormalizationGain : undefined
      return [entry.id, volume(album ?? song?.NormalizationGain)]
    }),
  )
