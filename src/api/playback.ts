import { ApiError, type ApiClient } from '@/api/client'
import { jellyfin, jellyfinSession, setupFailed, unencryptedRefused, withKey, type JellyfinSession } from '@/api/jellyfin'

// Constellarr resolves the title and hands over the account's Jellyfin sign-in; the phone then streams from Jellyfin directly.
// Agreed in Constellarr-backlog#15.

export type PlaybackTarget = { kind: 'movie'; id: string } | { kind: 'episode'; seriesId: string; episodeId: string }

export type PlayMethod = 'DirectPlay' | 'Transcode'

export type Playback = {
  session: JellyfinSession
  itemId: string
  mediaSourceId: string
  playSessionId: string
  method: PlayMethod
  // Both carry the access token: never log them, put them in an error, or pass them through a route.
  source: string
  externalSubtitles: { uri: string; label: string }[]
  title: string
  subtitle?: string
  artworkURL: string
  duration: number
  resume: number
}

// failed is for the stop after a playback error: Jellyfin then keeps the resume point and watched state it had.
export type PlaybackState = { position: number; paused: boolean; failed?: boolean }
export type PlaybackEvent = 'start' | 'progress' | 'stopped'

const ticksPerSecond = 10_000_000

type JellyfinStream = { Type?: string; Index: number; IsExternal?: boolean; Codec?: string; DisplayTitle?: string }
type JellyfinSource = { Id: string; VideoType?: string; TranscodingUrl?: string; MediaStreams?: JellyfinStream[] }
type JellyfinItem = { Name?: string; SeriesName?: string; ParentIndexNumber?: number; IndexNumber?: number; RunTimeTicks?: number; UserData?: { PlaybackPositionTicks?: number } }

// The one re-encode the app asks for: HLS with H.264 and stereo AAC, which every phone plays.
const deviceProfile = (maxBitrate: number) => ({
  Name: 'Constellarr',
  MaxStreamingBitrate: maxBitrate,
  MaxStaticBitrate: maxBitrate,
  DirectPlayProfiles: [],
  TranscodingProfiles: [
    { Container: 'ts', Type: 'Video', VideoCodec: 'h264', AudioCodec: 'aac', Protocol: 'hls', Context: 'Streaming', MaxAudioChannels: '2', MinSegments: 1, BreakOnNonKeyFrames: true },
  ],
  ContainerProfiles: [],
  CodecProfiles: [],
  SubtitleProfiles: [],
})

// The original file as it is: libVLC opens any container and codec, so the profile allows them all and conversion is off.
// No subtitle is chosen, so Jellyfin never decides one has to be burnt in; it reads the choice only beside a matching MediaSourceId.
const original = (userId: string, mediaSourceId: string) => ({
  UserId: userId,
  MediaSourceId: mediaSourceId,
  EnableDirectPlay: true,
  EnableDirectStream: true,
  EnableTranscoding: false,
  SubtitleStreamIndex: -1,
  DeviceProfile: { Name: 'Constellarr', MaxStaticBitrate: 1_000_000_000, MaxStreamingBitrate: 1_000_000_000, DirectPlayProfiles: [{ Type: 'Video' }], TranscodingProfiles: [], ContainerProfiles: [], CodecProfiles: [], SubtitleProfiles: [] },
})

const itemPath = (target: PlaybackTarget) => (target.kind === 'movie' ? `/movies/${encodeURIComponent(target.id)}/playback` : `/tv/${encodeURIComponent(target.seriesId)}/episodes/${encodeURIComponent(target.episodeId)}/playback`)

const episodeCode = (season?: number, episode?: number) => (season === undefined || episode === undefined ? '' : `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`)

// maxBitrate is in bits per second; leaving it out plays the original file. mayReach decides, before the Jellyfin token is
// first sent, whether Jellyfin's address may carry it: Constellarr may be on https while Jellyfin is plain http on the internet.
export async function loadPlayback(client: ApiClient, target: PlaybackTarget, mayReach: (serverURL: string) => Promise<boolean>, maxBitrate?: number, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<Playback> {
  // A player closed while Constellarr answered or the person was asked neither asks nor reaches Jellyfin.
  const open = () => {
    if (signal?.aborted) throw new Error('The player was closed.')
  }
  const session = await jellyfinSession(client, signal)
  const { itemId } = await client.get<{ itemId: string }>(itemPath(target), { signal }).catch(setupFailed('item'))
  open()
  if (!(await mayReach(session.serverURL)))
    throw unencryptedRefused()
  open()
  const { base, url, request } = jellyfin(session, fetcher)
  const id = encodeURIComponent(itemId)
  const userId = { userId: session.userId }
  const converted = maxBitrate !== undefined
  // Jellyfin names an item's own version after the item.
  const body = !converted ? original(session.userId, itemId) : { UserId: session.userId, MaxStreamingBitrate: maxBitrate, EnableDirectPlay: false, EnableDirectStream: false, EnableTranscoding: true, DeviceProfile: deviceProfile(maxBitrate) }
  const [item, info] = await Promise.all([
    request<JellyfinItem>('GET', `/Items/${id}`, userId, undefined, signal),
    request<{ MediaSources?: JellyfinSource[]; PlaySessionId?: string; ErrorCode?: string }>('POST', `/Items/${id}/PlaybackInfo`, userId, body, signal),
  ])

  const source = info.MediaSources?.[0]
  if (info.ErrorCode || !source || !info.PlaySessionId) throw new ApiError('server', 'Jellyfin has no playable file for this title.')
  if (converted && !source.TranscodingUrl) throw new ApiError('server', 'Jellyfin did not offer a converted stream for this title.')
  // Jellyfin cannot hand over a disc folder as one file and runs FFmpeg instead, so Original would quietly be a conversion.
  if (!converted && (source.VideoType === 'Dvd' || source.VideoType === 'BluRay'))
    throw new ApiError('invalid', 'This title is a DVD or Blu-ray folder, which Jellyfin cannot send as one file. It can convert it to a stream every phone plays.', 0, { conversionRequired: true })
  const token = { ApiKey: session.accessToken }
  const sourceId = encodeURIComponent(source.Id)
  // A converted stream is used only when the person chose one; Original never falls back to it silently.
  const stream = converted
    ? withKey(`${base}${source.TranscodingUrl}`, session.accessToken)
    : url(`/Videos/${id}/stream`, { static: 'true', mediaSourceId: source.Id, PlaySessionId: info.PlaySessionId, ...token })
  const episode = episodeCode(item.ParentIndexNumber, item.IndexNumber)

  return {
    session,
    itemId,
    mediaSourceId: source.Id,
    playSessionId: info.PlaySessionId,
    method: converted ? 'Transcode' : 'DirectPlay',
    source: stream,
    // Files beside the video, such as the ones Constellarr's subtitle search writes, are not inside the stream.
    externalSubtitles: (source.MediaStreams ?? [])
      .filter((s) => s.Type === 'Subtitle' && s.IsExternal && s.Codec)
      .map((s) => ({ uri: url(`/Videos/${id}/${sourceId}/Subtitles/${s.Index}/Stream.${s.Codec === 'subrip' ? 'srt' : s.Codec}`, token), label: s.DisplayTitle ?? `Subtitle ${s.Index}` })),
    title: item.Name ?? '',
    subtitle: target.kind === 'episode' ? [item.SeriesName, episode].filter(Boolean).join(' · ') || undefined : undefined,
    artworkURL: url(`/Items/${id}/Images/Primary`, { maxWidth: '600' }),
    duration: (item.RunTimeTicks ?? 0) / ticksPerSecond,
    resume: (item.UserData?.PlaybackPositionTicks ?? 0) / ticksPerSecond,
  }
}

const reportPaths: Record<PlaybackEvent, string> = { start: '/Sessions/Playing', progress: '/Sessions/Playing/Progress', stopped: '/Sessions/Playing/Stopped' }

// Lands on the signed-in person's Jellyfin account: resume position, watched state, and the session other clients see.
export async function reportPlayback(playback: Playback, event: PlaybackEvent, { position, paused, failed }: PlaybackState, signal?: AbortSignal, fetcher: typeof fetch = fetch) {
  const body = {
    ItemId: playback.itemId,
    MediaSourceId: playback.mediaSourceId,
    PlaySessionId: playback.playSessionId,
    PositionTicks: Math.round(Math.max(0, position) * ticksPerSecond),
    IsPaused: paused,
    CanSeek: true,
    PlayMethod: playback.method,
  }
  await jellyfin(playback.session, fetcher).request('POST', reportPaths[event], undefined, event === 'stopped' ? { ...body, Failed: !!failed } : body, signal)
}

export type PlaybackSupport = 'supported' | 'unsupported' | 'forbidden'

// Unsupported when this Constellarr server has no playback routes (404), forbidden when it refuses this sign-in (403: the
// session is given only to a phone's own sign-in, not to an API token), so Play can say so before opening the player. Any other
// answer means the route exists and the player explains it; the session itself is dropped, never kept.
export const playbackSupported = (client: ApiClient, signal?: AbortSignal) => routeSupport(client, '/playback/session', signal)

// Music came later than films. The library-wide list answers on every server that can stream music, even with nothing in it,
// so a 404 there means the server is too old, while a 404 for one album means Jellyfin does not have it yet.
export async function musicSupported(client: ApiClient, signal?: AbortSignal) {
  const support = await playbackSupported(client, signal)
  return support === 'supported' ? routeSupport(client, '/music/playback', signal) : support
}

const routeSupport = (client: ApiClient, path: string, signal?: AbortSignal) =>
  client.get<unknown>(path, { signal }).then(
    (): PlaybackSupport => 'supported',
    (error: unknown): PlaybackSupport => {
      if (!(error instanceof ApiError) || error.kind === 'network') throw error
      return error.kind === 'notFound' ? 'unsupported' : error.kind === 'forbidden' ? 'forbidden' : 'supported'
    },
  )
