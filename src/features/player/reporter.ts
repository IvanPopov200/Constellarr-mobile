import type { PlaybackEvent, PlaybackState } from '@/api/playback'

// Jellyfin's own clients report every ten seconds; faster only loads the server.
export const reportInterval = 10_000
// Pauses, and seeks and skips once the engine next reports its clock, are reported at once, but a burst of taps sends one report, not one each.
export const reportGap = 1_000
// A report still unanswered after this is abandoned, so one hung request cannot hold back the stop or the next player's start.
export const reportDeadline = 10_000
// A stop within this many seconds of the runtime is the end of the film; credits often run that long.
const endSlack = 30

let reports: Promise<unknown> = Promise.resolve()

// One report at a time, across players: a progress landing after a stop revives Now Playing and overwrites the resume point,
// and a quality switch's old stop must not land after the new stream's start.
export function enqueueReport(report: (signal: AbortSignal) => Promise<unknown>) {
  reports = reports.then(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    // The abort ends the request; the race frees the queue even if the request ignores it.
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error('The report took too long.'))
      }, reportDeadline)
    })
    return Promise.race([report(controller.signal), deadline]).finally(() => clearTimeout(timer))
  }).catch(() => {})
  return reports
}

export function createReporter(send: (event: PlaybackEvent, state: PlaybackState) => void, position: number) {
  let paused = false
  let phase: 'idle' | 'playing' | 'failed' | 'stopped' = 'idle'
  let last = 0
  let trailing: ReturnType<typeof setTimeout> | undefined
  // The engine's latest clock sample, and alone what is reported; before the first, the resume point the server gave.
  let clock = position
  // A seek issued since that sample, which may have moved playback anywhere. Loading at a position is one too.
  let seek: 'load' | 'person' | undefined = 'load'

  const state = (): PlaybackState => ({ position: clock, paused })

  const flush = () => {
    clearTimeout(trailing)
    trailing = undefined
    last = Date.now()
    send('progress', state())
  }

  const soon = () => {
    if (phase !== 'playing' || trailing) return
    const wait = last + reportGap - Date.now()
    if (wait <= 0) flush()
    else trailing = setTimeout(flush, wait)
  }

  return {
    // The first frame opens the session.
    start() {
      if (phase !== 'idle') return
      phase = 'playing'
      last = Date.now()
      send('start', state())
    },
    // The engine's clock drives the interval, so a paused or stalled film sends nothing; the first sample after a seek is reported soon.
    tick(seconds: number) {
      const landed = seek === 'person'
      clock = seconds
      seek = undefined
      if (landed) soon()
      else if (phase === 'playing' && !paused && !trailing && Date.now() - last >= reportInterval) flush()
    },
    paused(next: boolean) {
      if (next === paused) return
      paused = next
      soon()
    },
    seeked() {
      seek = 'person'
    },
    // Where the engine last was, which a quality switch or retry resumes from.
    position: () => clock,
    // The engine stopped without an error, which is how libVLC both ends a film and drops a stream. It is the end only when the
    // last sample is near a known runtime and no seek followed it; otherwise it returns false and must not mark the title watched.
    ended(duration: number) {
      if (seek || duration <= 0 || clock < duration - endSlack) return false
      clock = duration
      return true
    },
    // After an error only the stop is sent, and it says playback failed, so Jellyfin neither moves the resume point nor marks the title watched.
    failed() {
      if (phase !== 'playing') return
      clearTimeout(trailing)
      trailing = undefined
      phase = 'failed'
    },
    // Backgrounding: the moment people most often leave, and the OS may suspend the app before a throttled report fires.
    flush() {
      if (phase === 'playing') flush()
    },
    // Sends the last sample, because a torn-down engine reports zero.
    stop() {
      if (phase === 'playing' || phase === 'failed') send('stopped', { ...state(), failed: phase === 'failed' })
      clearTimeout(trailing)
      phase = 'stopped'
    },
  }
}
