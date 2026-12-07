import Constants from 'expo-constants'

import { ApiError, redirection, type ApiClient } from '@/api/client'

// Constellarr resolves the title and hands over the account's Jellyfin sign-in; the phone then streams from Jellyfin directly.
// Agreed in Constellarr-backlog#15.

export type PlaybackTarget = { kind: 'movie'; id: string } | { kind: 'episode'; seriesId: string; episodeId: string }

// Never stored: it lives in memory while the player is open.
export type JellyfinSession = { serverURL: string; userId: string; accessToken: string }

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

function jellyfin({ serverURL, accessToken }: JellyfinSession, fetcher: typeof fetch) {
  const base = serverURL.replace(/\/+$/, '')
  // No DeviceId, so Jellyfin keeps the device the server registered this token under.
  const authorization = `MediaBrowser Client="Constellarr", Device="Constellarr mobile", Version="${Constants.expoConfig?.version ?? '0'}", Token="${accessToken}"`
  const headers = { Authorization: authorization, 'X-Emby-Authorization': authorization, Accept: 'application/json', 'Content-Type': 'application/json' }
  const url = (path: string, query: Record<string, string> = {}) => `${base}${path}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`

  async function request<T>(method: 'GET' | 'POST', path: string, query?: Record<string, string>, body?: unknown, signal?: AbortSignal): Promise<T> {
    const address = url(path, query)
    let response: Response
    try {
      // Android drops Authorization when a redirect leaves the origin but keeps X-Emby-Authorization, so none is followed.
      response = await fetcher(address, { method, headers, signal, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body) })
    } catch {
      throw new ApiError('network', 'Jellyfin could not be reached. Check that this phone can reach your Jellyfin server.')
    }
    if (redirection(address, response))
      throw new ApiError('redirected', 'Jellyfin redirected the request, and the app does not send your Jellyfin sign-in on. Check the Jellyfin address set in Constellarr and any proxy or sign-in page in front of Jellyfin.', response.status)
    // Constellarr checks and replaces the sign-in each time the player asks for it, so trying again is the fix.
    if (response.status === 401) throw new ApiError('unauthorized', 'Jellyfin no longer accepts the sign-in Constellarr gave this phone. Try again to get a new one.', 401)
    if (!response.ok) throw new ApiError(response.status === 404 ? 'notFound' : 'server', `Jellyfin answered ${response.status}.`, response.status)
    const text = await response.text()
    try {
      return (text ? JSON.parse(text) : undefined) as T
    } catch {
      throw new ApiError('server', 'Jellyfin sent an answer the app could not read.')
    }
  }

  return { base, url, request }
}

const itemPath = (target: PlaybackTarget) => (target.kind === 'movie' ? `/movies/${encodeURIComponent(target.id)}/playback` : `/tv/${encodeURIComponent(target.seriesId)}/episodes/${encodeURIComponent(target.episodeId)}/playback`)

// The structured reasons a title cannot play yet, which the player answers with a step of its own instead of a retry.
export const needs = (error: unknown, flag: 'passwordRequired' | 'conversionRequired'): error is ApiError =>
  error instanceof ApiError && (error.body as Record<string, unknown> | undefined)?.[flag] === true

export const jellyfinCleartextMessage = 'Your server reaches Jellyfin without encryption; ask the owner to use HTTPS.'

export const isJellyfinCleartext = (error: ApiError) =>
  error.status === 409 && (error.body as { code?: unknown } | undefined)?.code === 'jellyfin_cleartext'

// Constellarr's own sentences are written for its web pages and may quote an address, so the player says only what it knows.
const setupFailed = (step: 'session' | 'item') => (error: unknown): never => {
  if (!(error instanceof ApiError) || error.kind === 'network' || error.kind === 'redirected') throw error
  const { kind, status } = error
  if (isJellyfinCleartext(error)) throw new ApiError('invalid', jellyfinCleartextMessage, 409)
  if (step === 'session' && needs(error, 'passwordRequired'))
    throw new ApiError('invalid', 'Quick Connect is off on your Jellyfin server, so Constellarr needs your Jellyfin password once to start playback for your account. Constellarr does not keep it.', 409, { passwordRequired: true })
  if (step === 'session' && status === 409) throw new ApiError('invalid', 'Your account is not linked to a Jellyfin user, or Jellyfin is not connected. Ask an administrator to check the Jellyfin connection in Constellarr.', 409)
  if (kind === 'notFound') throw new ApiError('notFound', step === 'item' ? 'Jellyfin does not have this title yet.' : 'This Constellarr server cannot hand playback to a phone yet. Update Constellarr.', 404)
  if (kind === 'unauthorized') throw new ApiError(kind, 'Constellarr no longer accepts this phone. Connect again with a new device token.', status)
  if (kind === 'forbidden') throw new ApiError(kind, 'Your account is not allowed to play from the library.', status)
  if (step === 'session' && status === 502) throw new ApiError(kind, 'Constellarr could not reach Jellyfin. Try again later.', status)
  throw new ApiError(kind, `Constellarr answered ${status} while getting the stream ready.`, status)
}

// Quick Connect is off: the person's Jellyfin password goes to Constellarr once, which signs in and keeps only the Jellyfin token.
export async function connectPlayback(client: ApiClient, password: string) {
  await client.post('/playback/session', { password }).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 400) throw new ApiError('invalid', 'Jellyfin did not accept that password.', 400)
    if (error instanceof ApiError && error.kind === 'rateLimited') throw new ApiError('rateLimited', 'Too many wrong passwords. Wait a few minutes, then try again.', 429)
    return setupFailed('session')(error)
  })
}

// Jellyfin 12 accepts the token in a media address only as ApiKey; the legacy api_key is refused.
const withKey = (address: string, token: string) =>
  /[?&]api_?key=/i.test(address) ? address.replace(/([?&])api_?key=/i, '$1ApiKey=') : `${address}${address.includes('?') ? '&' : '?'}${new URLSearchParams({ ApiKey: token })}`

const episodeCode = (season?: number, episode?: number) => (season === undefined || episode === undefined ? '' : `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`)

// maxBitrate is in bits per second; leaving it out plays the original file. mayReach decides, before the Jellyfin token is
// first sent, whether Jellyfin's address may carry it: Constellarr may be on https while Jellyfin is plain http on the internet.
export async function loadPlayback(client: ApiClient, target: PlaybackTarget, mayReach: (serverURL: string) => Promise<boolean>, maxBitrate?: number, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<Playback> {
  // A player closed while Constellarr answered or the person was asked neither asks nor reaches Jellyfin.
  const open = () => {
    if (signal?.aborted) throw new Error('The player was closed.')
  }
  const session = await client.get<JellyfinSession>('/playback/session', { signal }).catch(setupFailed('session'))
  const { itemId } = await client.get<{ itemId: string }>(itemPath(target), { signal }).catch(setupFailed('item'))
  open()
  if (!(await mayReach(session.serverURL)))
    throw new ApiError('invalid', 'Playback did not start, because Jellyfin\'s address in Constellarr is unencrypted http:// across the internet. Ask an administrator to give Jellyfin an https:// address in Constellarr.', 0)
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
export const playbackSupported = (client: ApiClient, signal?: AbortSignal) =>
  client.get<unknown>('/playback/session', { signal }).then(
    (): PlaybackSupport => 'supported',
    (error: unknown): PlaybackSupport => {
      if (!(error instanceof ApiError) || error.kind === 'network') throw error
      return error.kind === 'notFound' ? 'unsupported' : error.kind === 'forbidden' ? 'forbidden' : 'supported'
    },
  )
