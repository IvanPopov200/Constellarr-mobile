import { createReporter, enqueueReport, reportDeadline, reportGap, reportInterval } from '@/features/player/reporter'

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

function setup(position = 0) {
  const send = jest.fn()
  return { send, reporter: createReporter(send, position) }
}

const events = (send: jest.Mock) => send.mock.calls.map(([event, state]) => [event, state.position, state.paused])

describe('createReporter', () => {
  it('sends nothing before the first frame, then opens the session at the engine\'s clock', () => {
    const { send, reporter } = setup(600)
    reporter.tick(600)
    reporter.paused(true)
    reporter.seeked()
    expect(send).not.toHaveBeenCalled()
    reporter.start()
    reporter.start()
    expect(events(send)).toEqual([['start', 600, true]])
  })

  it('reports on the interval while playing, however often the engine ticks', () => {
    const { send, reporter } = setup()
    reporter.start()
    for (let second = 1; second <= 25; second++) {
      jest.advanceTimersByTime(1000)
      reporter.tick(second)
    }
    expect(events(send)).toEqual([
      ['start', 0, false],
      ['progress', 10, false],
      ['progress', 20, false],
    ])
  })

  it('reports a pause at once and stays quiet while paused', () => {
    const { send, reporter } = setup()
    reporter.start()
    jest.advanceTimersByTime(5000)
    reporter.tick(5)
    reporter.paused(true)
    reporter.paused(true)
    jest.advanceTimersByTime(60_000)
    reporter.tick(5)
    expect(events(send)).toEqual([
      ['start', 0, false],
      ['progress', 5, true],
    ])
  })

  it('reports a burst of skips once, at the engine\'s next sample, never at a target', () => {
    const { send, reporter } = setup()
    reporter.start()
    jest.advanceTimersByTime(reportGap)
    reporter.seeked()
    reporter.seeked()
    reporter.seeked()
    jest.advanceTimersByTime(reportGap)
    expect(events(send)).toEqual([['start', 0, false]])
    reporter.tick(30)
    expect(events(send).slice(1)).toEqual([['progress', 30, false]])
    reporter.seeked()
    reporter.tick(60)
    jest.advanceTimersByTime(reportGap)
    expect(events(send).slice(2)).toEqual([['progress', 60, false]])
    jest.advanceTimersByTime(reportInterval)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('reports the last sample, not the end, when the engine stops after a seek to the end before reporting again', () => {
    const { send, reporter } = setup(100)
    reporter.start()
    jest.advanceTimersByTime(1000)
    reporter.tick(101)
    reporter.seeked()
    expect(reporter.ended(7200)).toBe(false)
    expect(reporter.position()).toBe(101)
    reporter.flush()
    reporter.stop()
    expect(events(send)).toEqual([
      ['start', 100, false],
      ['progress', 101, false],
      ['stopped', 101, false],
    ])
  })

  it.each([
    ['a clip shorter than the credits allowance', 24],
    ['an unknown runtime', 0],
  ])('does not take a stop after an unanswered seek for the end, even for %s', (_, duration) => {
    const { send, reporter } = setup(0)
    reporter.start()
    reporter.tick(1)
    reporter.seeked()
    expect(reporter.ended(duration)).toBe(false)
    reporter.stop()
    expect(send).toHaveBeenLastCalledWith('stopped', { position: 1, paused: false, failed: false })
  })

  it('never takes a stop for the end when the runtime is unknown', () => {
    const { reporter } = setup(100)
    reporter.start()
    reporter.tick(100)
    expect(reporter.ended(0)).toBe(false)
  })

  it('closes during a pending seek at the last sample', () => {
    const { send, reporter } = setup(5370)
    reporter.start()
    reporter.tick(5370)
    reporter.seeked()
    reporter.stop()
    expect(send).toHaveBeenLastCalledWith('stopped', { position: 5370, paused: false, failed: false })
  })

  it.each([
    ['a known', 5400],
    ['an unknown', 0],
  ])('reports the resume point before the first sample, and a stop then is not the end, with %s runtime', (_, duration) => {
    const { send, reporter } = setup(5380)
    reporter.start()
    expect(reporter.position()).toBe(5380)
    expect(reporter.ended(duration)).toBe(false)
    reporter.stop()
    expect(send).toHaveBeenLastCalledWith('stopped', { position: 5380, paused: false, failed: false })
  })

  it('reports where the engine is when it ignores a seek, and takes the end once that clock reaches it', () => {
    const { send, reporter } = setup(5300)
    reporter.start()
    reporter.tick(5300)
    reporter.seeked()
    for (let second = 1; second <= 80; second++) {
      jest.advanceTimersByTime(1000)
      reporter.tick(5300 + second)
    }
    expect(reporter.position()).toBe(5380)
    expect(events(send).at(-1)).toEqual(['progress', 5371, false])
    expect(reporter.ended(5400)).toBe(true)
    reporter.stop()
    expect(events(send).at(-1)).toEqual(['stopped', 5400, false])
  })

  it('reports a skip that buffered for nine seconds where it landed', () => {
    const { send, reporter } = setup(100)
    reporter.start()
    reporter.tick(100)
    reporter.seeked()
    jest.advanceTimersByTime(9000)
    reporter.tick(110)
    jest.advanceTimersByTime(250)
    reporter.tick(110.25)
    reporter.stop()
    expect(events(send).slice(1)).toEqual([
      ['progress', 110, false],
      ['stopped', 110.25, false],
    ])
  })

  it('reports a scrub where the engine first reports, short of the target, and resumes a quality switch there', () => {
    const { send, reporter } = setup(100)
    reporter.start()
    reporter.tick(100)
    reporter.seeked()
    jest.advanceTimersByTime(500)
    reporter.tick(597)
    expect(reporter.position()).toBe(597)
    jest.advanceTimersByTime(reportGap + reportInterval)
    reporter.tick(607)
    expect(events(send).slice(1)).toEqual([
      ['progress', 597, false],
      ['progress', 607, false],
    ])
    expect(reporter.position()).toBe(607)
  })

  it.each([
    ['is the end when the clock is near the runtime', 120, true],
    ['is not the end mid-film', 5400, false],
  ])('reports the clock after an ignored rewind, and a stop then %s', (_, duration, end) => {
    const { send, reporter } = setup(100)
    reporter.start()
    reporter.tick(100)
    reporter.seeked()
    jest.advanceTimersByTime(9000)
    reporter.tick(100)
    expect(events(send).at(-1)).toEqual(['progress', 100, false])
    expect(reporter.ended(duration)).toBe(end)
  })

  it('stops at the end of the film when it ends near the last sample, whatever the sample said', () => {
    const { send, reporter } = setup(5370)
    reporter.start()
    reporter.tick(5370)
    expect(reporter.ended(5400)).toBe(true)
    reporter.stop()
    expect(events(send).at(-1)).toEqual(['stopped', 5400, false])
  })

  it('takes the end once the engine reports after a seek', () => {
    const { reporter } = setup(0)
    reporter.start()
    reporter.seeked()
    reporter.tick(23.5)
    expect(reporter.ended(24)).toBe(true)
  })

  it('stops once, with the last position the engine reported, and cancels a pending report', () => {
    const { send, reporter } = setup(40)
    reporter.start()
    reporter.tick(42)
    reporter.paused(true)
    reporter.seeked()
    reporter.stop()
    reporter.stop()
    jest.advanceTimersByTime(reportGap)
    reporter.tick(0)
    expect(events(send)).toEqual([
      ['start', 40, false],
      ['stopped', 42, true],
    ])
  })

  it('after an error saves the last sample as progress, then sends nothing more but a stop that says playback failed', () => {
    const { send, reporter } = setup(4800)
    reporter.start()
    jest.advanceTimersByTime(reportInterval - 1)
    reporter.tick(4809)
    reporter.failed()
    reporter.paused(true)
    reporter.flush()
    jest.advanceTimersByTime(reportInterval)
    reporter.stop()
    expect(send.mock.calls.map(([event, state]) => [event, state])).toEqual([
      ['start', { position: 4800, paused: false }],
      ['progress', { position: 4809, paused: false }],
      ['stopped', { position: 4809, paused: true, failed: true }],
    ])
  })

  it('says an ordinary stop did not fail', () => {
    const { send, reporter } = setup()
    reporter.start()
    reporter.tick(0)
    reporter.stop()
    expect(send).toHaveBeenLastCalledWith('stopped', { position: 0, paused: false, failed: false })
  })

  it('reports at once when the app goes to the background, even right after another report', () => {
    const { send, reporter } = setup()
    reporter.start()
    jest.advanceTimersByTime(reportGap)
    reporter.tick(3)
    reporter.paused(true)
    jest.advanceTimersByTime(100)
    reporter.tick(4)
    reporter.flush()
    expect(events(send)).toEqual([
      ['start', 0, false],
      ['progress', 3, true],
      ['progress', 4, true],
    ])
  })

  it('sends no stop for a film that never started', () => {
    const { send, reporter } = setup()
    reporter.stop()
    reporter.start()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('enqueueReport', () => {
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

  it('abandons a hung report at its deadline, so the stop and the next start still go, in order', async () => {
    const order: string[] = []
    const signals: AbortSignal[] = []
    // A request that ignores the abort entirely still cannot hold the queue.
    enqueueReport((signal) => {
      order.push('progress')
      signals.push(signal)
      return new Promise(() => {})
    })
    enqueueReport(async () => void order.push('stopped'))
    const last = enqueueReport(async () => void order.push('start'))
    await jest.advanceTimersByTimeAsync(reportDeadline - 1)
    expect(order).toEqual(['progress'])
    expect(signals[0].aborted).toBe(false)
    await jest.advanceTimersByTimeAsync(1)
    await last
    expect(signals[0].aborted).toBe(true)
    expect(order).toEqual(['progress', 'stopped', 'start'])
  })

  it('sends one report at a time, in order, and keeps going after a failure', async () => {
    jest.useRealTimers()
    const order: string[] = []
    const release: (() => void)[] = []
    const report = (name: string, fail = false) => () =>
      new Promise<void>((resolve, reject) => {
        order.push(name)
        release.push(() => (fail ? reject(new Error(name)) : resolve()))
      })
    enqueueReport(report('progress', true))
    enqueueReport(report('stopped'))
    const last = enqueueReport(report('start'))
    await Promise.resolve()
    expect(order).toEqual(['progress'])
    release[0]()
    await settle()
    expect(order).toEqual(['progress', 'stopped'])
    release[1]()
    await settle()
    release[2]()
    await last
    expect(order).toEqual(['progress', 'stopped', 'start'])
  })
})
