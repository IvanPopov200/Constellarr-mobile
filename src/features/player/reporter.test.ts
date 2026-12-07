import { createReporter, enqueueReport, reportDeadline, reportGap, reportInterval } from '@/features/player/reporter'

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

function setup(position = 0) {
  const send = jest.fn()
  return { send, reporter: createReporter(send, position) }
}

const events = (send: jest.Mock) => send.mock.calls.map(([event, state]) => [event, state.position, state.paused])

describe('createReporter', () => {
  it('sends nothing before the first frame, then opens the session at the confirmed position', () => {
    const { send, reporter } = setup(600)
    reporter.tick(600)
    reporter.paused(true)
    reporter.seeked(700)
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

  it('reports a burst of skips once, where the engine lands, and only when it lands', () => {
    const { send, reporter } = setup()
    reporter.start()
    jest.advanceTimersByTime(reportGap)
    reporter.seeked(10)
    reporter.seeked(20)
    reporter.seeked(30)
    jest.advanceTimersByTime(reportGap)
    expect(events(send)).toEqual([['start', 0, false]])
    expect(reporter.tick(30)).toBe(true)
    expect(events(send).slice(1)).toEqual([['progress', 30, false]])
    reporter.seeked(60)
    reporter.tick(60)
    jest.advanceTimersByTime(reportGap)
    expect(events(send).slice(2)).toEqual([['progress', 60, false]])
    jest.advanceTimersByTime(reportInterval)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('never reports a seek the engine has not confirmed, so it cannot mark the title watched', () => {
    const { send, reporter } = setup(100)
    reporter.start()
    jest.advanceTimersByTime(1000)
    reporter.tick(101)
    reporter.seeked(7199)
    jest.advanceTimersByTime(reportGap)
    reporter.flush()
    reporter.stop()
    expect(events(send)).toEqual([
      ['start', 100, false],
      ['progress', 101, false],
      ['stopped', 101, false],
    ])
    expect(send).toHaveBeenLastCalledWith('stopped', expect.objectContaining({ failed: true }))
  })

  it('closes during an unconfirmed seek back from the end at the confirmed position, as failed, so it is not the end', () => {
    const { send, reporter } = setup(5370)
    reporter.start()
    reporter.tick(5370)
    reporter.seeked(100)
    expect(reporter.ended(5400)).toBe(false)
    reporter.stop()
    expect(send).toHaveBeenLastCalledWith('stopped', { position: 5370, paused: false, failed: true })
  })

  it.each([
    ['a known', 5400],
    ['an unknown', 0],
  ])('does not take a stop before the first sample of a resume for the end, with %s runtime', (_, duration) => {
    const { send, reporter } = setup(5380)
    reporter.start()
    expect(reporter.ended(duration)).toBe(false)
    reporter.stop()
    expect(send).toHaveBeenLastCalledWith('stopped', { position: 5380, paused: false, failed: true })
  })

  it('stops once, with the last position the engine reported, and cancels a pending report', () => {
    const { send, reporter } = setup(40)
    reporter.start()
    reporter.tick(42)
    reporter.paused(true)
    reporter.seeked(50)
    reporter.stop()
    reporter.stop()
    jest.advanceTimersByTime(reportGap)
    reporter.tick(0)
    expect(events(send)).toEqual([
      ['start', 40, false],
      ['stopped', 42, true],
    ])
  })

  it('ignores a clock tick from before the latest seek until the engine lands near it', () => {
    const { send, reporter } = setup()
    reporter.start()
    reporter.seeked(900)
    reporter.seeked(1000)
    expect(reporter.tick(901)).toBe(false)
    reporter.stop()
    expect(events(send).at(-1)).toEqual(['stopped', 0, false])
  })

  it('keeps where a seek landed when a sample from before it arrives late', () => {
    const { send, reporter } = setup(450)
    reporter.start()
    reporter.seeked(900)
    reporter.seeked(901)
    expect(reporter.tick(900)).toBe(true)
    expect(reporter.tick(450)).toBe(false)
    reporter.flush()
    reporter.stop()
    expect(events(send).slice(-2)).toEqual([
      ['progress', 900, false],
      ['stopped', 900, false],
    ])
  })

  it('never lets a lone stale sample win, however long the seek takes', () => {
    const { send, reporter } = setup(450)
    reporter.start()
    reporter.seeked(1000)
    jest.advanceTimersByTime(6_000)
    expect(reporter.tick(450)).toBe(false)
    jest.advanceTimersByTime(250)
    expect(reporter.tick(1006)).toBe(true)
    reporter.stop()
    expect(events(send).at(-1)).toEqual(['stopped', 1006, false])
  })

  it('follows a jump the clock keeps to, such as a lock-screen seek or a seek that never landed, once the seek has had its time', () => {
    const { reporter } = setup()
    reporter.start()
    jest.advanceTimersByTime(5000)
    expect(reporter.tick(5)).toBe(true)
    expect(reporter.tick(400)).toBe(false)
    jest.advanceTimersByTime(250)
    expect(reporter.tick(400.25)).toBe(true)
    reporter.seeked(1000)
    jest.advanceTimersByTime(1000)
    expect(reporter.tick(30)).toBe(false)
    expect(reporter.tick(31)).toBe(false)
    jest.advanceTimersByTime(5000)
    expect(reporter.tick(36)).toBe(false)
    jest.advanceTimersByTime(250)
    expect(reporter.tick(36.25)).toBe(true)
  })

  it.each([
    ['back near the credits', 5360],
    ['forward', 5380],
  ])('keeps a seek %s pending while the clock it left plays on, so it cannot mark the title watched, until a seek lands', (_, target) => {
    const { send, reporter } = setup(5370)
    reporter.start()
    reporter.tick(5370)
    reporter.seeked(target)
    // The screen follows the clock again once the seek has had its time; the report does not.
    for (let step = 1; step <= 120; step++) {
      jest.advanceTimersByTime(250)
      expect(reporter.tick(5370 + step / 4)).toBe(step >= 20)
    }
    expect(reporter.position()).toBe(5370)
    expect(reporter.ended(5400)).toBe(false)
    reporter.seeked(target)
    expect(reporter.tick(target + 0.25)).toBe(true)
    reporter.stop()
    expect(send).toHaveBeenLastCalledWith('stopped', { position: target + 0.25, paused: false, failed: false })
  })

  it('lands a skip that buffered for nearly as long as the skip, whether the clock went quiet or stood still meanwhile', () => {
    for (const stalled of [false, true]) {
      const { send, reporter } = setup(100)
      reporter.start()
      reporter.tick(100)
      reporter.seeked(110)
      for (let step = 1; step <= 36; step++) {
        jest.advanceTimersByTime(250)
        if (stalled && step < 36) reporter.tick(100)
      }
      expect(reporter.tick(110)).toBe(true)
      jest.advanceTimersByTime(250)
      expect(reporter.tick(110.25)).toBe(true)
      jest.advanceTimersByTime(reportGap)
      reporter.stop()
      expect(events(send).slice(-2)).toEqual([
        ['progress', 110, false],
        ['stopped', 110.25, false],
      ])
    }
  })

  it('shows the clock again after a seek libVLC ignored, but still reports the stop as failed at the confirmed position', () => {
    const { send, reporter } = setup(100)
    reporter.start()
    reporter.tick(100)
    reporter.seeked(1000)
    const shown = []
    for (let step = 1; step <= 40; step++) {
      jest.advanceTimersByTime(250)
      shown.push(reporter.tick(100 + step / 4))
    }
    expect(shown.indexOf(true)).toBe(19)
    expect(shown.slice(19).every(Boolean)).toBe(true)
    expect(reporter.ended(0)).toBe(false)
    expect(reporter.position()).toBe(100)
    reporter.flush()
    reporter.stop()
    expect(events(send).slice(1)).toEqual([
      ['progress', 100, false],
      ['stopped', 100, false],
    ])
    expect(send).toHaveBeenLastCalledWith('stopped', expect.objectContaining({ failed: true }))
  })

  it('passes over an early sample from the clock a four-second seek left, and lands the seek when the engine gets there', () => {
    const { send, reporter } = setup(100)
    reporter.start()
    reporter.tick(100)
    reporter.seeked(104)
    jest.advanceTimersByTime(250)
    expect(reporter.tick(100.25)).toBe(false)
    jest.advanceTimersByTime(250)
    expect(reporter.tick(104)).toBe(true)
    reporter.stop()
    expect(send).toHaveBeenLastCalledWith('stopped', { position: 104, paused: false, failed: false })
  })

  it('lands a seek too small to tell apart from the clock it left', () => {
    const { reporter } = setup(100)
    reporter.start()
    reporter.tick(100)
    reporter.seeked(103)
    jest.advanceTimersByTime(1000)
    expect(reporter.tick(101)).toBe(true)
    expect(reporter.ended(101.5)).toBe(true)
  })

  it('lands a seek made while paused, however long the pause', () => {
    const { reporter } = setup(100)
    reporter.start()
    reporter.tick(100)
    reporter.paused(true)
    jest.advanceTimersByTime(600_000)
    reporter.seeked(400)
    expect(reporter.tick(400)).toBe(true)
  })

  it('stops at the end of the film when it ends near the confirmed clock, whatever the clock last said', () => {
    const { send, reporter } = setup(5370)
    reporter.start()
    reporter.tick(5370)
    expect(reporter.ended(5400)).toBe(true)
    reporter.stop()
    expect(events(send).at(-1)).toEqual(['stopped', 5400, false])
  })

  it('does not take an end right after an unconfirmed seek for the end of the film, and resumes from the confirmed clock', () => {
    const { send, reporter } = setup(100)
    reporter.start()
    jest.advanceTimersByTime(1000)
    reporter.tick(101)
    reporter.seeked(7199)
    expect(reporter.ended(7200)).toBe(false)
    expect(reporter.position()).toBe(101)
    reporter.failed()
    reporter.stop()
    expect(send).toHaveBeenLastCalledWith('stopped', { position: 101, paused: false, failed: true })
  })

  it('takes an end for the end of the film when the runtime is unknown', () => {
    const { reporter } = setup(100)
    reporter.start()
    reporter.tick(100)
    expect(reporter.ended(0)).toBe(true)
  })

  it.each([
    ['a clip shorter than the credits allowance', 24],
    ['an unknown runtime', 0],
  ])('fails a stop before a seek is confirmed, even for %s', (_, duration) => {
    const { send, reporter } = setup(0)
    reporter.start()
    jest.advanceTimersByTime(1000)
    reporter.tick(1)
    reporter.seeked(23)
    expect(reporter.ended(duration)).toBe(false)
    reporter.failed()
    reporter.stop()
    expect(send).toHaveBeenLastCalledWith('stopped', { position: 1, paused: false, failed: true })
  })

  it('takes the end once the seek is confirmed', () => {
    const { reporter } = setup(0)
    reporter.start()
    reporter.seeked(23)
    reporter.tick(23.5)
    expect(reporter.ended(24)).toBe(true)
  })

  it('after an error sends nothing more but a stop that says playback failed', () => {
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
