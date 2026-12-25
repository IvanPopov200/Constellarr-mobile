import { reportDeadline } from '@/api/playback'
import { createMusicReports, type Listen } from '@/player/music-reports'

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

const session = (token: string) => ({ serverURL: 'https://jf.example', userId: 'u1', accessToken: token })

function setup(songs: Partial<Listen>[] = [{}]) {
  const hold = { session: session('jf-1') }
  const listens = songs.map((song, i): Listen => ({ id: `q${i}`, itemId: `it${i}`, converted: false, duration: 180, hold, ...song }))
  const fetcher = jest.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }))
  const events = createMusicReports((id) => listens.find((listen) => listen.id === id), fetcher as unknown as typeof fetch)
  let position = 0
  // The engine's clock: each second of playback moves time and position together.
  const play = async (seconds: number, duration = 0) => {
    for (let i = 0; i < seconds; i++) {
      await jest.advanceTimersByTimeAsync(1000)
      events.onProgress?.(++position, duration)
    }
    await jest.advanceTimersByTimeAsync(0)
  }
  const at = async (seconds: number) => {
    position = seconds
    events.onProgress?.(seconds, 0)
    await jest.advanceTimersByTimeAsync(0)
  }
  const start = async (id = 'q0') => {
    position = 0
    events.onTrack?.(id)
    events.onState?.('playing')
    await at(0)
  }
  const settle = () => jest.advanceTimersByTimeAsync(0)
  const sent = () =>
    fetcher.mock.calls.map(([url, init]) => {
      const body = JSON.parse(String(init?.body))
      return [url.replace('https://jf.example/Sessions/Playing', '') || 'start', body.ItemId, body.PositionTicks / 1e7, body.IsPaused, body.Failed, body.PlaySessionId]
    })
  const tokens = () => fetcher.mock.calls.map(([, init]) => /Token="([^"]+)"/.exec(String((init?.headers as Record<string, string>).Authorization))?.[1])
  return { events, hold, fetcher, listens, play, at, start, settle, sent, tokens }
}

describe('music reports', () => {
  it('reports nothing for a song skipped after a few seconds', async () => {
    const { events, play, start, settle, fetcher } = setup([{}, {}])
    await start()
    await play(8)
    events.onTrack?.('q1')
    await settle()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('ends the conversion of a skipped converted song with a failed stop, which counts nothing', async () => {
    const { events, play, start, settle, sent } = setup([{ converted: true }, {}])
    await start()
    await play(8)
    events.onTrack?.('q1')
    await settle()
    expect(sent()).toEqual([['/Stopped', 'it0', 8, false, true, 'q0']])
  })

  it('starts after 30 seconds of listening, reports every ten, and stops at full length when the next song follows', async () => {
    const { events, play, start, settle, sent } = setup([{}, {}])
    await start()
    await play(29)
    expect(sent()).toEqual([])
    await play(1)
    expect(sent()).toEqual([['start', 'it0', 30, false, undefined, undefined]])
    await play(20)
    expect(sent().map(([event, , position]) => [event, position])).toEqual([['start', 30], ['/Progress', 40], ['/Progress', 50]])
    await play(129)
    events.onTrack?.('q1')
    await settle()
    expect(sent().at(-1)).toEqual(['/Stopped', 'it0', 180, false, false, undefined])
  })

  it('counts half of a song shorter than a minute', async () => {
    const { play, start, sent } = setup([{ duration: 20 }])
    await start()
    await play(9)
    expect(sent()).toEqual([])
    await play(1)
    expect(sent()).toEqual([['start', 'it0', 10, false, undefined, undefined]])
  })

  it('names the conversion it reports on, and a song played twice counts twice', async () => {
    const { events, play, start, settle, sent } = setup([{ converted: true }, { converted: true, itemId: 'it0' }])
    await start()
    await play(40)
    await start('q1')
    await play(30)
    events.onTrack?.(null)
    await settle()
    expect(sent().filter(([event]) => event !== '/Progress')).toEqual([
      ['start', 'it0', 30, false, undefined, 'q0'],
      ['/Stopped', 'it0', 40, false, false, 'q0'],
      ['start', 'it0', 30, false, undefined, 'q1'],
      ['/Stopped', 'it0', 30, false, false, 'q1'],
    ])
  })

  it('reports pausing and resuming at once, but nothing while the song has not counted', async () => {
    const { events, play, start, settle, sent } = setup()
    await start()
    await play(5)
    events.onState?.('paused')
    events.onState?.('playing')
    await settle()
    expect(sent()).toEqual([])
    await play(30)
    events.onState?.('paused')
    await settle()
    events.onState?.('buffering')
    events.onState?.('playing')
    await settle()
    expect(sent()).toEqual([
      // Listening counts again from the first sample after the resume.
      ['start', 'it0', 31, false, undefined, undefined],
      ['/Progress', 'it0', 35, true, undefined, undefined],
      ['/Progress', 'it0', 35, false, undefined, undefined],
    ])
  })

  it('counts listening, not a seek forward, and reports where a seek landed soon after', async () => {
    const { at, play, start, sent } = setup()
    await start()
    await play(5)
    await at(150)
    await play(24)
    expect(sent()).toEqual([])
    await play(1)
    expect(sent()).toEqual([['start', 'it0', 175, false, undefined, undefined]])
    await at(60)
    expect(sent()).toHaveLength(1)
    await play(1)
    expect(sent().at(-1)).toEqual(['/Progress', 'it0', 61, false, undefined, undefined])
  })

  it('takes repeat one for a new play that counts again', async () => {
    const { at, play, start, sent } = setup()
    await start()
    await play(179)
    await at(0)
    await play(30)
    expect(sent().filter(([event]) => event !== '/Progress')).toEqual([
      ['start', 'it0', 30, false, undefined, undefined],
      ['/Stopped', 'it0', 180, false, false, undefined],
      ['start', 'it0', 30, false, undefined, undefined],
    ])
  })

  it('stops at the last position when the queue is cleared, and at full length when it ends', async () => {
    const { events, play, start, settle, sent } = setup([{}, {}])
    await start()
    await play(45)
    events.onState?.('idle')
    events.onTrack?.(null)
    await settle()
    expect(sent().at(-1)).toEqual(['/Stopped', 'it0', 45, false, false, undefined])
    await start('q1')
    await play(178, 180)
    events.onState?.('ended')
    await settle()
    expect(sent().at(-1)).toEqual(['/Stopped', 'it1', 180, false, false, undefined])
    await play(3)
    expect(sent().at(-1)?.[0]).toBe('/Stopped')
  })

  it('plays a finished queue again as a new play', async () => {
    const { events, at, play, start, sent } = setup()
    await start()
    await play(178)
    events.onState?.('ended')
    events.onState?.('playing')
    await at(0)
    await play(30)
    expect(sent().filter(([event]) => event !== '/Progress').map(([event]) => event)).toEqual(['start', '/Stopped', 'start'])
  })

  it('counts nothing for a song that fails before it counted, and stops one that fails after where it was, marked failed', async () => {
    const { events, play, start, settle, sent } = setup([{}, {}, {}])
    await start()
    await play(10)
    events.onError?.('q0', 'This song could not be played.')
    await start('q1')
    await play(178)
    events.onError?.('q1', 'This song could not be played.')
    events.onTrack?.('q2')
    await settle()
    expect(sent().filter(([, item]) => item === 'it0')).toEqual([])
    expect(sent().at(-1)).toEqual(['/Stopped', 'it1', 178, false, true, undefined])
  })

  it('leaves the playing song alone when a song further on fails', async () => {
    const { events, play, start, settle, sent } = setup([{}, {}])
    await start()
    await play(40)
    events.onError?.('q1', 'This song could not be played.')
    events.onTrack?.('q1')
    await settle()
    expect(sent().at(-1)).toEqual(['/Stopped', 'it0', 40, false, false, undefined])
  })

  it('carries on one listen when the queue goes back to a song that failed', async () => {
    const { events, at, play, start, settle, sent } = setup([{}, {}])
    await start()
    await play(20)
    events.onError?.('q0', 'This song could not be played.')
    await start('q1')
    await play(2)
    events.returning('q0')
    events.onTrack?.('q0')
    await at(20)
    await play(10)
    expect(sent().filter(([, item]) => item === 'it0')).toEqual([['start', 'it0', 30, false, undefined, undefined]])
    events.onError?.('q0', 'This song could not be played.')
    await start('q1')
    events.returning('q0')
    events.onTrack?.('q0')
    await at(30)
    await play(1)
    events.onTrack?.(null)
    await settle()
    expect(sent().filter(([, item]) => item === 'it0')).toEqual([
      ['start', 'it0', 30, false, undefined, undefined],
      ['/Stopped', 'it0', 30, false, true, undefined],
      ['/Progress', 'it0', 31, false, undefined, undefined],
      ['/Stopped', 'it0', 31, false, false, undefined],
    ])
  })

  it('names the play session once a failed original comes back as a conversion', async () => {
    const { events, listens, at, play, start, sent } = setup([{}, {}])
    await start()
    await play(31)
    events.onError?.('q0', 'This song could not be played.')
    await start('q1')
    listens[0].converted = true
    events.returning('q0')
    events.onTrack?.('q0')
    await at(31)
    await play(10)
    const resumed = sent().filter(([, item]) => item === 'it0').slice(2)
    expect(resumed.length).toBeGreaterThan(0)
    expect(resumed.every((report) => report[5] === 'q0')).toBe(true)
  })

  it('ends the conversion of a song converted in place, without a track change, when the queue is cleared', async () => {
    const { events, listens, play, start, settle, sent } = setup()
    await start()
    await play(5)
    events.onError?.('q0', 'This song could not be played.')
    listens[0].converted = true
    await play(5)
    events.onTrack?.(null)
    await settle()
    expect(sent()).toEqual([['/Stopped', 'it0', 10, false, true, 'q0']])
  })

  it('takes repeat one for a new play also when the song was resumed a second before its end', async () => {
    const { events, start, settle, sent } = setup([{ duration: 20 }])
    const second = async (position: number) => {
      await jest.advanceTimersByTimeAsync(1000)
      events.onProgress?.(position, 20)
    }
    await start()
    events.onProgress?.(13, 20, true)
    for (let position = 14; position <= 19; position++) await second(position)
    events.onState?.('paused')
    events.onState?.('playing')
    for (let position = 0; position <= 7; position++) await second(position)
    await settle()
    expect(sent().filter(([event]) => event === 'start')).toEqual([])
  })

  it('counts no listening across a pause, whatever the person sought meanwhile', async () => {
    const { events, play, start, settle, sent } = setup()
    await start()
    await play(2)
    events.onState?.('paused')
    await jest.advanceTimersByTimeAsync(45_000)
    events.onProgress?.(35, 0, true)
    events.onState?.('playing')
    await settle()
    await play(1)
    expect(sent()).toEqual([])
  })

  it('takes a seek back to the start for a seek, not a repeat, and a rewind in a song of unknown length too', async () => {
    const { events, at, play, start, sent } = setup([{}, { duration: 0 }])
    await start()
    await play(178)
    events.onProgress?.(0, 180, true)
    await play(30)
    await start('q1')
    await play(40)
    await at(2)
    await play(30)
    expect(sent().filter(([event]) => event === 'start').map(([, item]) => item)).toEqual(['it0', 'it1'])
  })

  it('closes a song that fails with nothing after it, once, and carries on its listen when it plays again', async () => {
    const { events, play, start, settle, sent } = setup([{ converted: true }])
    await start()
    await play(10)
    events.onError?.('q0', 'This song could not be played.')
    events.onState?.('paused')
    events.onState?.('paused')
    await settle()
    expect(sent()).toEqual([['/Stopped', 'it0', 10, false, true, 'q0']])
    events.returning('q0')
    events.onState?.('playing')
    await play(21)
    expect(sent().filter(([event]) => event === 'start')).toEqual([['start', 'it0', 31, false, undefined, 'q0']])
  })

  it('counts a failed listen again only on a return to it, not when the song is simply played again', async () => {
    const { events, play, start, settle, sent } = setup([{}, {}])
    await start()
    await play(35)
    events.onError?.('q0', 'This song could not be played.')
    await start('q1')
    await play(178, 180)
    events.onState?.('ended')
    await settle()
    await start('q0')
    await play(30)
    expect(sent().filter(([event, item]) => event === 'start' && item === 'it0')).toHaveLength(2)
  })

  it('adds no listening while paused, whatever progress the engine sends', async () => {
    const { events, play, start, sent } = setup()
    await start()
    events.onState?.('paused')
    await play(40)
    expect(sent()).toEqual([])
  })

  it('reports with the sign-in that is current when each report goes out', async () => {
    const { hold, play, start, tokens, events, settle } = setup()
    await start()
    await play(30)
    hold.session = session('jf-2')
    await play(10)
    // A cleared queue takes a new hold, but this song keeps the one it began under.
    events.onTrack?.(null)
    await settle()
    expect(tokens()).toEqual(['jf-1', 'jf-2', 'jf-2'])
  })

  it('lets neither a hung report nor a failed one hold back the next', async () => {
    const { fetcher, events, play, start, settle, sent } = setup([{}, {}, {}])
    // The start never answers, the stop after it fails, and the next start still goes out once the first has had its deadline.
    fetcher.mockImplementationOnce(() => new Promise<Response>(() => undefined)).mockRejectedValueOnce(new Error('offline'))
    await start()
    await play(30)
    events.onTrack?.('q1')
    await start('q1')
    await jest.advanceTimersByTimeAsync(reportDeadline)
    await play(30)
    await settle()
    expect(sent().map(([event, item]) => `${event} ${item}`)).toEqual(['start it0', '/Stopped it0', 'start it1'])
  })
})
