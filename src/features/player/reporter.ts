import type { PlaybackEvent, PlaybackState } from '@/api/playback'

// Jellyfin's own clients report every ten seconds; faster only loads the server.
export const reportInterval = 10_000
// Pauses, and seeks and skips once the engine lands, are reported at once, but a burst of taps sends one report, not one each.
export const reportGap = 1_000
// A report still unanswered after this is abandoned, so one hung request cannot hold back the stop or the next player's start.
export const reportDeadline = 10_000
// How far a clock sample may stray from where playback should be and still be believed.
const seekSlack = 2
// For this long after a seek the clock is believed only near the seek or where it landed, since samples from before it are still arriving.
const seekPatience = 5_000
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

type Sample = { position: number; at: number }

export function createReporter(send: (event: PlaybackEvent, state: PlaybackState) => void, position: number) {
  let paused = false
  let phase: 'idle' | 'playing' | 'failed' | 'stopped' = 'idle'
  let last = 0
  let trailing: ReturnType<typeof setTimeout> | undefined
  // The engine's confirmed clock, which alone is reported, and where the person asked to go until the clock gets there.
  // Loading at a position is a seek too.
  let clock: Sample = { position, at: Date.now() }
  let requested: Sample | undefined = clock
  // A sample that broke from the clock; a second one that follows on from it shows the jump was real, such as a lock-screen seek.
  let jump: Sample | undefined
  let seekAt = clock.at
  // The clock as it stood when the latest seek was asked for: a sample that merely continues it says libVLC ignored the seek.
  let left: Sample | undefined

  // An unconfirmed seek is never reported: a seek that never lands must not move the resume point or mark the title watched.
  const state = (): PlaybackState => ({ position: clock.position, paused })
  // While the load position or a seek is unconfirmed, the person is not where the clock says, so no stop is the end of the
  // film and every stop is marked failed: Jellyfin keeps the resume point and watched state it had.
  const unconfirmed = () => requested !== undefined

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
    // The engine's clock drives the interval, so a paused or stalled film sends nothing.
    // Returns false for a sample that is not believed, which the screen ignores too.
    tick(seconds: number) {
      const now = Date.now()
      const follows = (from: Sample) => seconds >= from.position - seekSlack && seconds <= from.position + (now - from.at) / 1000 + seekSlack
      const settled = now - seekAt >= seekPatience
      // A seek too small to tell apart from the clock it left may land on either.
      const ignored = requested !== undefined && left !== undefined && Math.abs(requested.position - left.position) > 2 * seekSlack && follows(left)
      if (ignored || (!follows(requested ?? clock) && !(settled && jump && follows(jump)))) {
        if (settled && !ignored) jump = { position: seconds, at: now }
        return false
      }
      // The load position starts as both clock and request, so only a seek made since is reported as landing.
      const landed = requested !== undefined && requested !== clock
      clock = { position: seconds, at: now }
      requested = jump = undefined
      if (landed) soon()
      else if (phase === 'playing' && !paused && !trailing && now - last >= reportInterval) flush()
      return true
    },
    paused(next: boolean) {
      if (next === paused) return
      paused = next
      soon()
    },
    seeked(seconds: number) {
      seekAt = Date.now()
      requested = { position: seconds, at: seekAt }
      left = { position: clock.position, at: seekAt }
      jump = undefined
    },
    // Where the engine last confirmed it was, which a quality switch or retry resumes from.
    position: () => clock.position,
    // The engine stopped without an error, which is how libVLC both ends a film and drops a stream. Only a confirmed clock near
    // the runtime makes that the end, which the clock may not quite show; a stop mid-film, or while unconfirmed, whatever the
    // runtime, returns false and must not mark the title watched.
    ended(duration: number) {
      if (unconfirmed() || (duration > 0 && clock.position < duration - endSlack)) return false
      clock = { position: Math.max(clock.position, duration), at: Date.now() }
      requested = undefined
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
    // Sends the last believed position, because a torn-down engine reports zero.
    stop() {
      if (phase === 'playing' || phase === 'failed') send('stopped', { ...state(), failed: phase === 'failed' || unconfirmed() })
      clearTimeout(trailing)
      phase = 'stopped'
    },
  }
}
