import type { PlaybackEvent, PlaybackState } from '@/api/playback'

// Jellyfin's own clients report every ten seconds; faster only loads the server.
export const reportInterval = 10_000
// Pauses, seeks, and skips are reported at once, but a burst of taps sends one report, not one each.
export const reportGap = 1_000
// A seek that lands this far from where it was asked, or takes this long to land, is believed anyway.
const seekSlack = 2
const seekPatience = 5_000

let reports: Promise<unknown> = Promise.resolve()

// One report at a time, across players: a progress landing after a stop revives Now Playing and overwrites the resume point,
// and a quality switch's old stop must not land after the new stream's start.
export function enqueueReport(report: () => Promise<unknown>) {
  reports = reports.then(report).catch(() => {})
  return reports
}

export function createReporter(send: (event: PlaybackEvent, state: PlaybackState) => void, position: number) {
  let state: PlaybackState = { position, paused: false }
  let phase: 'idle' | 'playing' | 'stopped' = 'idle'
  let last = 0
  let trailing: ReturnType<typeof setTimeout> | undefined
  let seek: { to: number; at: number } | undefined

  const flush = () => {
    clearTimeout(trailing)
    trailing = undefined
    last = Date.now()
    send('progress', state)
  }

  const now = (change: Partial<PlaybackState>) => {
    state = { ...state, ...change }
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
      send('start', state)
    },
    // The engine's clock drives the interval, so a paused or stalled film sends nothing.
    // Returns false for a tick from before the latest seek, which the screen ignores too.
    tick(position: number) {
      if (seek) {
        const waited = Date.now() - seek.at
        if (Math.abs(position - seek.to) > seekSlack + waited / 1000 && waited < seekPatience) return false
        seek = undefined
      }
      state = { ...state, position }
      if (phase === 'playing' && !state.paused && !trailing && Date.now() - last >= reportInterval) flush()
      return true
    },
    paused(paused: boolean) {
      if (paused !== state.paused) now({ paused })
    },
    seeked(position: number) {
      seek = { to: position, at: Date.now() }
      now({ position })
    },
    // Backgrounding: the moment people most often leave, and the OS may suspend the app before a throttled report fires.
    flush() {
      if (phase === 'playing') flush()
    },
    // Sends the last position the engine reported, because a torn-down engine reports zero.
    stop() {
      if (phase === 'playing') send('stopped', state)
      clearTimeout(trailing)
      phase = 'stopped'
    },
  }
}
