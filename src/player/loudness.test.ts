import type { AudioItem } from '@/api/jellyfin'
import { volumes } from '@/player/loudness'

const items = new Map<string, AudioItem>(
  [
    { Id: 'loud', NormalizationGain: -10.6 },
    { Id: 'loud-1', AlbumId: 'loud', NormalizationGain: -10.5 },
    { Id: 'loud-2', AlbumId: 'loud', NormalizationGain: -12.6 },
    { Id: 'quiet', NormalizationGain: 19.3 },
    { Id: 'quiet-1', AlbumId: 'quiet', NormalizationGain: 19.3 },
    { Id: 'plain-1', AlbumId: 'plain', NormalizationGain: -2.5 },
    { Id: 'unmeasured', AlbumId: 'loud' },
    { Id: 'lone', AlbumId: 'unmeasured-album', NormalizationGain: -8 },
  ].map((item) => [item.Id, item]),
)
const entry = (itemId: string, albumId = itemId.split('-')[0]) => ({ id: `q-${itemId}`, itemId, albumId })
const decibels = (volume: number | undefined) => (volume === undefined ? undefined : Math.round(20 * Math.log10(volume) * 10) / 10)
const levels = (queue: ReturnType<typeof entry>[], shuffle = false) => Object.values(volumes(queue, shuffle, items)).map(decibels)

describe('volumes', () => {
  it('aims at -14 LUFS, turning down only what is louder, and leaves quiet music at full volume', () => {
    expect(levels([entry('loud-1')])).toEqual([-6.5])
    expect(levels([entry('quiet-1')])).toEqual([0])
    expect(levels([entry('plain-1')])).toEqual([0])
  })

  it('gives songs among their own album the album gain, so it stays the same inside it', () => {
    expect(levels([entry('loud-1'), entry('loud-2'), entry('quiet-1')])).toEqual([-6.6, -6.6, 0])
  })

  it('gives each song its own gain in a shuffled queue and between other albums', () => {
    expect(levels([entry('loud-1'), entry('loud-2')], true)).toEqual([-6.5, -8.6])
    expect(levels([entry('quiet-1'), entry('loud-2'), entry('plain-1')])).toEqual([0, -8.6, 0])
  })

  it('leaves a song without a measurement unchanged, and falls back to its own gain when its album has none', () => {
    expect(levels([entry('unmeasured', 'loud'), entry('missing', 'loud')])).toEqual([-6.6, undefined])
    expect(levels([entry('lone', 'x'), { ...entry('lone', 'x'), id: 'again' }])).toEqual([-4, -4])
  })
})
