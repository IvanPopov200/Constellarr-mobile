import { playerHref, targetFromParams } from '@/player/route'

describe('player route', () => {
  it.each([{ kind: 'movie', id: 'm1' } as const, { kind: 'episode', seriesId: 's1', episodeId: 'e1' } as const])('reads back what it wrote for %j', (target) => {
    expect(targetFromParams(playerHref(target).params)).toEqual(target)
  })

  it.each([{}, { kind: 'movie' }, { kind: 'episode', id: 's1' }, { kind: 'song', id: 'x' }, { kind: 'movie', id: ['a', 'b'] }])('refuses %j', (params) => {
    expect(targetFromParams(params)).toBeNull()
  })
})
