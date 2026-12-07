import type { PlaybackEvent, PlaybackState } from '@/api/playback'

// Jellyfin's own clients report every ten seconds; faster only loads the server.
export const reportInterval = 10_000
// Pauses, seeks, and skips are reported at once, but a burst of taps sends one report, not one each.
export const reportGap = 1_000

export function createReporter(send: (event: PlaybackEvent, state: PlaybackState) => void, position: number) {
  let state: PlaybackState = { position, paused: false }
  let phase: 'idle' | 'playing' | 'stopped' = 'idle'
  let last = 0
  let trailing: ReturnType<typeof setTimeout> | undefined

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
    tick(position: number) {
      state = { ...state, position }
      if (phase === 'playing' && !state.paused && !trailing && Date.now() - last >= reportInterval) flush()
    },
    paused(paused: boolean) {
      if (paused !== state.paused) now({ paused })
    },
    seeked: (position: number) => now({ position }),
    // Backgrounding: the moment people most often leave.
    flush: () => now({}),
    // Sends the last position the engine reported, because a torn-down engine reports zero.
    stop() {
      if (phase === 'playing') send('stopped', state)
      clearTimeout(trailing)
      phase = 'stopped'
    },
  }
}
