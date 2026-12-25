import type { JellyfinSession } from '@/api/jellyfin'
import { enqueueReport, reportGap, reportInterval, reportPlayback, type PlaybackEvent, type PlaybackState } from '@/api/playback'
import type { MusicEvents } from '@/player/music-engine'

// A queued song as reports name it; its queue id is its play session while Jellyfin converts it. hold is the sign-in it began
// under, renewed in place in the middle of a song and still readable once the queue let it go.
export type Listen = { id: string; itemId: string; converted: boolean; duration: number; hold: { readonly session: JellyfinSession | null } }

// Jellyfin counts a song from its start report, and a progress or stop past 5% of it marks it played even without one, so
// nothing goes out before the person has listened this long: 30 seconds, as scrobblers count a play, or half a shorter song.
const countAfter = 30
// The engine samples its clock every second, or every five on songs over an hour; a song left this close to its end finished.
const endSlack = 6

type Play = Listen & { position: number; length: number; sampled: number; listened: number; paused: boolean; started: boolean; reported: number; jumped: boolean; failed: boolean; returned: boolean }

// Start, progress and stop for each song, from the engine's own events, so it keeps going while the screen is locked.
// returning tells it the queue is going back to a song that failed, which carries on that song's listen.
export function createMusicReports(find: (id: string) => Listen | undefined, fetcher: typeof fetch = fetch): MusicEvents & { returning: (id: string) => void } {
  let current: string | null = null
  let playing = false
  let play: Play | null = null
  // Plays that failed, by queue id, and the one the queue is going back to; any other start of that song is a new listen.
  const failed = new Map<string, Play>()
  let back: string | null = null

  const send = (p: Play, event: PlaybackEvent, state: PlaybackState) => {
    p.reported = Date.now()
    void enqueueReport((signal) => {
      const { session } = p.hold
      if (!session) return Promise.resolve()
      const song = { session, itemId: p.itemId, mediaSourceId: p.itemId, playSessionId: p.converted ? p.id : undefined, method: p.converted ? 'Transcode' : 'DirectPlay' } as const
      return reportPlayback(song, event, state, signal, fetcher)
    })
  }

  const begin = () => {
    const resumed = current !== null && current === back ? failed.get(current) : undefined
    back = null
    if (current !== null) failed.delete(current)
    if (resumed) {
      // Jellyfin counts every start, so a resumed listen that already counted reopens its session with progress alone. It may
      // come back as a conversion, which needs its play session named.
      play = { ...resumed, converted: find(resumed.id)?.converted ?? resumed.converted, paused: !playing, failed: false, jumped: true, sampled: 0, returned: true }
      return
    }
    const listen = current === null ? undefined : find(current)
    play = listen ? { ...listen, position: 0, length: listen.duration, sampled: 0, listened: 0, paused: !playing, started: false, reported: 0, jumped: false, failed: false, returned: false } : null
  }

  // A song left before it counted reports nothing, but a converted one ends its conversion with a failed stop, which Jellyfin
  // applies to no play data. A failed song stops where it really was.
  const finish = () => {
    const p = play
    play = null
    if (!p) return
    if (p.failed) failed.set(p.id, p)
    // The song may have come back as a conversion since its report began.
    p.converted = find(p.id)?.converted ?? p.converted
    const position = !p.failed && p.length > 0 && p.position >= p.length - endSlack ? p.length : p.position
    if (p.started || p.converted) send(p, 'stopped', { position, paused: p.paused, failed: p.failed || !p.started })
  }

  return {
    returning: (id) => void (back = id),
    onTrack: (id) => {
      finish()
      for (const kept of failed.keys()) if (id === null || !find(kept)) failed.delete(kept)
      current = id
      begin()
    },
    onState: (state) => {
      playing = state === 'playing' || state === 'buffering'
      if (!play && playing) begin()
      // Playback that stops on a failed song closes its report and conversion, once; going back to it continues the listen.
      if (state === 'ended' || state === 'idle' || (!playing && play?.failed)) return finish()
      if (!play || play.paused === !playing) return
      play.paused = !playing
      // Listening is measured from the first sample after a pause or resume, so a seek in between is not listening.
      play.sampled = 0
      if (play.started) send(play, 'progress', { position: play.position, paused: play.paused })
    },
    // The engine may name a song further on; only the playing one has a report to mark.
    onError: (id) => {
      if (play?.id !== id) return
      play.failed = true
      if (!playing) finish()
    },
    onProgress: (position, duration, sought = false) => {
      if (!play && playing) begin()
      // Repeat one, or the engine going back to the start of a song that finished: it plays again, and counts again, also
      // when it was resumed just before its end. A song gone back to after it failed waits for its first sample, which the
      // seek to where it was may still be on its way to.
      if (play && (play.sampled || !play.returned) && !sought && play.length > 0 && position < play.position && play.position >= play.length - endSlack && position < endSlack) {
        finish()
        begin()
      }
      const p = play
      if (!p) return
      if (duration > 0) p.length = duration
      const now = Date.now()
      const step = position - p.position
      // The clock moving with time is listening; any other move is a seek, reported where it landed.
      if (playing && !sought && p.sampled && step >= 0 && step <= (now - p.sampled) / 1000 + 1) p.listened += step
      else if (p.sampled || sought) p.jumped = true
      p.position = position
      p.sampled = now
      p.returned = false
      if (!p.started) {
        if (p.listened < (p.length > 0 ? Math.min(countAfter, p.length / 2) : countAfter)) return
        p.started = true
        p.jumped = false
        return send(p, 'start', { position, paused: p.paused })
      }
      if (now - p.reported < (p.jumped ? reportGap : reportInterval)) return
      p.jumped = false
      send(p, 'progress', { position, paused: p.paused })
    },
  }
}
