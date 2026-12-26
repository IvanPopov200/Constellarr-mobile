import Constants from 'expo-constants'
import { Platform } from 'react-native'

import { ApiError, redirection, type ApiClient } from '@/api/client'

// The account's Jellyfin sign-in, which Constellarr hands over for films and music alike; the phone then talks to Jellyfin directly.

// Never stored: it lives in memory while the player is open or music is queued.
export type JellyfinSession = { serverURL: string; userId: string; accessToken: string }

export function jellyfin({ serverURL, accessToken }: JellyfinSession, fetcher: typeof fetch = fetch) {
  const base = serverURL.replace(/\/+$/, '')
  // No DeviceId, so Jellyfin keeps the device the server registered this token under.
  const authorization = `MediaBrowser Client="Constellarr", Device="Constellarr mobile", Version="${Constants.expoConfig?.version ?? '0'}", Token="${accessToken}"`
  const headers = { Authorization: authorization, 'X-Emby-Authorization': authorization, Accept: 'application/json', 'Content-Type': 'application/json' }
  const url = (path: string, query: Record<string, string> = {}) => `${base}${path}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`

  async function request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, query?: Record<string, string>, body?: unknown, signal?: AbortSignal): Promise<T> {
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

// The structured reasons a title cannot play yet, which the player answers with a step of its own instead of a retry.
export const needs = (error: unknown, flag: 'passwordRequired' | 'conversionRequired'): error is ApiError =>
  error instanceof ApiError && (error.body as Record<string, unknown> | undefined)?.[flag] === true

export const jellyfinCleartextMessage = 'Your server reaches Jellyfin without encryption; ask the owner to use HTTPS.'

export const isJellyfinCleartext = (error: ApiError) =>
  error.status === 409 && (error.body as { code?: unknown } | undefined)?.code === 'jellyfin_cleartext'

// Constellarr's own sentences are written for its web pages and may quote an address, so the player says only what it knows.
// missing is what a 404 from the item step means.
export const setupFailed = (step: 'session' | 'item', missing = 'Jellyfin does not have this title yet.') => (error: unknown): never => {
  if (!(error instanceof ApiError) || error.kind === 'network' || error.kind === 'redirected') throw error
  const { kind, status } = error
  if (isJellyfinCleartext(error)) throw new ApiError('invalid', jellyfinCleartextMessage, 409)
  if (step === 'session' && needs(error, 'passwordRequired'))
    throw new ApiError('invalid', 'Quick Connect is off on your Jellyfin server, so Constellarr needs your Jellyfin password once to start playback for your account. Constellarr does not keep it.', 409, { passwordRequired: true })
  // Either step answers 409 when Jellyfin is not connected.
  if (status === 409) throw new ApiError('invalid', 'Your account is not linked to a Jellyfin user, or Jellyfin is not connected. Ask an administrator to check the Jellyfin connection in Constellarr.', 409)
  if (kind === 'notFound') throw new ApiError('notFound', step === 'item' ? missing : 'This Constellarr server cannot hand playback to a phone yet. Update Constellarr.', 404)
  if (kind === 'unauthorized') throw new ApiError(kind, 'Constellarr no longer accepts this phone. Connect again with a new device token.', status)
  if (kind === 'forbidden') throw new ApiError(kind, 'Your account is not allowed to play from the library.', status)
  if (step === 'session' && status === 502) throw new ApiError(kind, 'Constellarr could not reach Jellyfin. Try again later.', status)
  throw new ApiError(kind, `Constellarr answered ${status} while getting the stream ready.`, status)
}

// Who Jellyfin takes a sign-in's token for: the first request under every new sign-in.
export const jellyfinUser = (session: JellyfinSession, signal?: AbortSignal, fetcher: typeof fetch = fetch) => jellyfin(session, fetcher).request<{ Id?: string }>('GET', '/Users/Me', undefined, undefined, signal)

export const jellyfinSession = (client: ApiClient, signal?: AbortSignal) => client.get<JellyfinSession>('/playback/session', { signal }).catch(setupFailed('session'))

export const unencryptedRefused = (what = 'Playback did not start') =>
  new ApiError('invalid', `${what}, because Jellyfin\'s address in Constellarr is unencrypted http:// across the internet. Ask an administrator to give Jellyfin an https:// address in Constellarr.`, 0)

// Quick Connect is off: the person's Jellyfin password goes to Constellarr once, which signs in and keeps only the Jellyfin token.
export async function connectPlayback(client: ApiClient, password: string, signal?: AbortSignal) {
  await client.post('/playback/session', { password }, { signal }).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 400) throw new ApiError('invalid', 'Jellyfin did not accept that password.', 400)
    if (error instanceof ApiError && error.kind === 'rateLimited') throw new ApiError('rateLimited', 'Too many wrong passwords. Wait a few minutes, then try again.', 429)
    return setupFailed('session')(error)
  })
}

// Jellyfin 12 accepts the token in a media address only as ApiKey; the legacy api_key is refused.
export const withKey = (address: string, token: string) =>
  /[?&]api_?key=/i.test(address) ? address.replace(/([?&])api_?key=/i, '$1ApiKey=') : `${address}${address.includes('?') ? '&' : '?'}${new URLSearchParams({ ApiKey: token })}`

// What each platform's music engine plays as it is, by Constellarr's format names. The engine work measures the real list; keep it one table.
const originalFormats: Partial<Record<typeof Platform.OS, string[]>> = {
  ios: ['flac', 'aac', 'mp3', 'wav', 'alac', 'aiff'],
  android: ['flac', 'aac', 'mp3', 'wav', 'opus', 'vorbis'],
}

export const playsOriginal = (format: string, os = Platform.OS) => originalFormats[os]?.includes(format.toLowerCase()) ?? false

// Constellarr's lossless formats (backend/internal/music/releases.go).
const losslessFormats = ['flac', 'alac', 'wav', 'aiff', 'ape', 'dsd', 'wavpack']

// A song's file in Constellarr's format names, from what Jellyfin probed: the audio codec, and the container for raw PCM.
export function audioFormat(source: { Container?: string; MediaStreams?: { Type?: string; Codec?: string }[] } | undefined) {
  const codec = source?.MediaStreams?.find((stream) => stream.Type === 'Audio')?.Codec?.toLowerCase() ?? ''
  const container = source?.Container?.toLowerCase() ?? ''
  const format = codec.startsWith('pcm_') ? (container.startsWith('aif') ? 'aiff' : 'wav') : codec.startsWith('wma') ? 'wma' : codec.startsWith('dsd_') ? 'dsd' : codec || container
  return { format, lossless: losslessFormats.includes(format) || codec === 'wmalossless' }
}

// converted: Jellyfin converts it even where the table says the phone plays it, after the original failed there.
export type AudioFile = { itemId: string; format: string; lossless: boolean; converted?: boolean }

// Carries the token: never log it, put it in an error, or pass it through a route. Anything the phone cannot open Jellyfin converts
// as HLS, the one converted form with an exact length that seeks: AAC in MPEG-TS, whose timestamps survive Jellyfin restarting the
// conversion at a seek, or lossless FLAC, which only fMP4 carries and whose timestamps restart at zero when Jellyfin restarts it.
// playSessionId keeps conversions apart and must be unique: Jellyfin answers a request naming a known one with that session's
// stream, whatever item it asks for, so the original file goes without one.
export function audioSource(session: JellyfinSession, { itemId, format, lossless, converted }: AudioFile, playSessionId: string, os = Platform.OS) {
  const { url } = jellyfin(session)
  const id = encodeURIComponent(itemId)
  const common = { mediaSourceId: itemId, ApiKey: session.accessToken }
  if (!(converted ?? !playsOriginal(format, os))) return url(`/Audio/${id}/stream`, { static: 'true', ...common })
  const conversion: Record<string, string> = lossless ? { audioCodec: 'flac', segmentContainer: 'mp4' } : { audioCodec: 'aac', audioBitRate: '256000', segmentContainer: 'ts' }
  return url(`/Audio/${id}/main.m3u8`, { ...conversion, playSessionId, ...common })
}

// Opens without a token, which the lock screen needs.
export const artworkURL = (session: JellyfinSession, itemId: string) => jellyfin(session).url(`/Items/${encodeURIComponent(itemId)}/Images/Primary`, { maxWidth: '600' })

// What the music queue reads about songs and albums: Jellyfin's loudness measurement, in decibels to -18 LUFS, and the person's own marks.
export type AudioItem = { Id: string; AlbumId?: string; NormalizationGain?: number; UserData?: { IsFavorite?: boolean; LastPlayedDate?: string } }

// A favourite song or album as the Favourites view reads it.
export type FavouriteItem = AudioItem & {
  Type: 'Audio' | 'MusicAlbum'
  Name?: string
  Artists?: string[]
  AlbumArtist?: string
  RunTimeTicks?: number
  MediaSources?: { Container?: string; MediaStreams?: { Type?: string; Codec?: string }[] }[]
}

export const audioItems = (session: JellyfinSession, ids: string[], signal?: AbortSignal, fetcher: typeof fetch = fetch) =>
  jellyfin(session, fetcher)
    .request<{ Items?: AudioItem[] }>('GET', '/Items', { userId: session.userId, ids: ids.join(','), enableUserData: 'true' }, undefined, signal)
    .then((answer) => answer?.Items ?? [])

// The person's favourite songs and albums, by name: Jellyfin keeps no date for a favourite to sort by.
export const favouriteItems = (session: JellyfinSession, signal?: AbortSignal, fetcher: typeof fetch = fetch) =>
  jellyfin(session, fetcher)
    .request<{ Items?: FavouriteItem[] }>(
      'GET',
      '/Items',
      { userId: session.userId, recursive: 'true', filters: 'IsFavorite', includeItemTypes: 'Audio,MusicAlbum', sortBy: 'SortName', fields: 'MediaSources', enableImages: 'false', enableUserData: 'true' },
      undefined,
      signal,
    )
    .then((answer) => answer?.Items ?? [])

// The songs the person last played, newest first; enough of them to reach back through a couple of dozen albums.
export const recentlyPlayed = (session: JellyfinSession, signal?: AbortSignal, fetcher: typeof fetch = fetch) =>
  jellyfin(session, fetcher)
    .request<{ Items?: AudioItem[] }>(
      'GET',
      '/Items',
      { userId: session.userId, recursive: 'true', filters: 'IsPlayed', includeItemTypes: 'Audio', sortBy: 'DatePlayed', sortOrder: 'Descending', limit: '300', enableImages: 'false', enableUserData: 'true' },
      undefined,
      signal,
    )
    .then((answer) => answer?.Items ?? [])

// Saves a favourite to the person's Jellyfin account (Jellyfin 10.9 and later) and resolves with what Jellyfin then holds.
export const saveFavourite = (session: JellyfinSession, itemId: string, on: boolean, signal?: AbortSignal, fetcher: typeof fetch = fetch) =>
  jellyfin(session, fetcher)
    .request<{ IsFavorite?: boolean } | undefined>(on ? 'POST' : 'DELETE', `/UserFavoriteItems/${encodeURIComponent(itemId)}`, { userId: session.userId }, undefined, signal)
    .then((answer) => answer?.IsFavorite ?? on)
