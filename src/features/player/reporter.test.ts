import { createReporter, enqueueReport, reportGap, reportInterval } from '@/features/player/reporter'

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

function setup(position = 0) {
  const send = jest.fn()
  return { send, reporter: createReporter(send, position) }
}

const events = (send: jest.Mock) => send.mock.calls.map(([event, state]) => [event, state.position, state.paused])

describe('createReporter', () => {
  it('sends nothing before the first frame, then opens the session at the start position', () => {
    const { send, reporter } = setup(600)
    reporter.tick(600)
    reporter.paused(true)
    reporter.seeked(700)
    expect(send).not.toHaveBeenCalled()
    reporter.start()
    reporter.start()
    expect(events(send)).toEqual([['start', 700, true]])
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

  it('turns a burst of skips into one report of where they ended', () => {
    const { send, reporter } = setup()
    reporter.start()
    jest.advanceTimersByTime(reportGap)
    reporter.seeked(10)
    reporter.seeked(20)
    reporter.seeked(30)
    expect(events(send)).toEqual([
      ['start', 0, false],
      ['progress', 10, false],
    ])
    jest.advanceTimersByTime(reportGap)
    expect(events(send).slice(2)).toEqual([['progress', 30, false]])
    jest.advanceTimersByTime(reportInterval)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('stops once, with the last position the engine reported, and cancels a pending report', () => {
    const { send, reporter } = setup()
    reporter.start()
    reporter.tick(42)
    reporter.seeked(50)
    reporter.stop()
    reporter.stop()
    jest.advanceTimersByTime(reportGap)
    reporter.tick(0)
    expect(events(send)).toEqual([
      ['start', 0, false],
      ['stopped', 50, false],
    ])
  })

  it('ignores a clock tick from before the latest seek until the engine lands near it', () => {
    const { send, reporter } = setup()
    reporter.start()
    reporter.seeked(900)
    reporter.seeked(1000)
    expect(reporter.tick(901)).toBe(false)
    reporter.stop()
    expect(events(send).at(-1)).toEqual(['stopped', 1000, false])
  })

  it('follows the clock again once the seek lands, or after waiting long enough for it', () => {
    const { reporter } = setup()
    reporter.start()
    reporter.seeked(1000)
    expect(reporter.tick(999)).toBe(true)
    expect(reporter.tick(400)).toBe(true)
    reporter.seeked(1000)
    jest.advanceTimersByTime(5_000)
    expect(reporter.tick(990)).toBe(true)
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
