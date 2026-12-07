import { createReporter, reportGap, reportInterval } from '@/features/player/reporter'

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
    reporter.flush()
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

  it('sends no stop for a film that never started', () => {
    const { send, reporter } = setup()
    reporter.stop()
    reporter.start()
    expect(send).not.toHaveBeenCalled()
  })
})
