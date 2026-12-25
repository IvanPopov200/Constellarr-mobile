import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { ReactElement, ReactNode } from 'react'
import { Platform, Pressable } from 'react-native'

import { ApiError } from '@/api/client'
import type { MusicEvents } from '@/player/music-engine'
import { maySendSecret } from '@/session/consent'
import { notify } from '@/ui/confirm'
import { SongMenu, useMusicActions } from '@/features/library/music-play'
import { FavouriteButton } from '@/ui/favourite-button'

import { useFavouriteMarks } from './favourites'
import { MusicProvider, useMusic, useQueue } from './music'
import type { Song } from './music-queue'

// The player's index loads the video engine; the heart needs only these.
jest.mock('@/player', () => ({ ...jest.requireActual('@/player/favourites'), ...jest.requireActual('@/player/music') }))
jest.mock('@/session/consent', () => ({ maySendSecret: jest.fn(async () => true) }))
jest.mock('@/ui/confirm', () => ({ notify: jest.fn() }))
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default)
const mockSession = { client: null as { get: jest.Mock; post?: jest.Mock } | null, connection: { serverURL: 'https://constellarr.example' } }
jest.mock('@/session/session', () => ({ useSession: () => mockSession, useApi: () => mockSession.client }))
const mockSubscribers = new Set<MusicEvents>()
const mockEngine = {
  load: jest.fn(async () => undefined),
  insert: jest.fn(async () => undefined),
  remove: jest.fn(async () => undefined),
  arrange: jest.fn(async () => undefined),
  replaceSources: jest.fn(async () => undefined),
  setVolumes: jest.fn(async () => undefined),
  setFavourites: jest.fn(async (_favourites: Record<string, boolean>) => undefined),
  clear: jest.fn(async () => undefined),
  play: jest.fn(async () => undefined),
  pause: jest.fn(async () => undefined),
  seek: jest.fn(async () => undefined),
  next: jest.fn(async () => undefined),
  previous: jest.fn(async () => undefined),
  skipTo: jest.fn(async () => undefined),
  setRepeat: jest.fn(async () => undefined),
  subscribe: jest.fn((events: MusicEvents) => {
    mockSubscribers.add(events)
    return () => void mockSubscribers.delete(events)
  }),
}
jest.mock('@/player/nitro-music', () => ({
  get musicEngine() {
    return mockEngine
  },
}))

// Jellyfin on the other end: which items are favourites, whether it refuses writes, and what it waits for before answering one;
// readsFrom holds the reads of one server only.
const jellyfin = { held: new Set<string>(), refuse: false, gate: Promise.resolve(), reads: Promise.resolve(), readsFrom: {} as Record<string, Promise<void>> }
const fetcher = jest.fn(async (url: string, init?: RequestInit) => {
  const { host, pathname, searchParams } = new URL(url)
  const json = (body: unknown) => new Response(JSON.stringify(body))
  // A new sign-in's first request, which Jellyfin answers with the user the token belongs to.
  if (pathname === '/Users/Me') return json({ Id: 'person' })
  if (pathname === '/Items') await Promise.all([jellyfin.reads, jellyfin.readsFrom[host]])
  if (pathname === '/Items') return json({ Items: (searchParams.get('ids') ?? '').split(',').map((Id) => ({ Id, UserData: { IsFavorite: jellyfin.held.has(Id) } })) })
  if (pathname.startsWith('/UserFavoriteItems/')) {
    await jellyfin.gate
    if (jellyfin.refuse) return new Response('', { status: 500 })
    const id = decodeURIComponent(pathname.split('/').pop() ?? '')
    if (init?.method === 'POST') jellyfin.held.add(id)
    else jellyfin.held.delete(id)
    return json({ IsFavorite: jellyfin.held.has(id) })
  }
  return new Response(null, { status: 204 })
})

const signIn = (serverURL = 'https://jf.example', accessToken = 'jf-token') => ({ get: jest.fn(async () => ({ serverURL, userId: 'u1', accessToken })) })
const writes = () => fetcher.mock.calls.filter(([url]) => url.includes('/UserFavoriteItems/')).map(([url, init]) => `${init?.method} ${new URL(url).pathname}`)
const writesTo = () => fetcher.mock.calls.filter(([url]) => url.includes('/UserFavoriteItems/')).map(([url, init]) => `${init?.method} ${new URL(url).host} ${/Token="([^"]+)"/.exec(String((init?.headers as Record<string, string>).Authorization))?.[1]}`)
const held = () => {
  let release = () => {}
  return { gate: new Promise<void>((resolve) => (release = resolve)), release: () => act(async () => release()) }
}
const reads = () => fetcher.mock.calls.filter(([url]) => new URL(url).pathname === '/Items')
const selected = (label: string) => screen.getByLabelText(label).props.accessibilityState?.selected
const song: Song = { key: 's1', title: 'Alpha', artist: 'Band', album: 'First', duration: 200, cover: null, itemId: 's1', albumItemId: 'jb1', format: 'flac', lossless: true, albumId: 'b1', artistId: 'a1' }

function Page({ show = true }: { show?: boolean }) {
  const music = useMusic()
  const queue = useQueue()
  // What happens when Jellyfin names another user under the same Constellarr connection: the account ends, and the queue
  // connects the next one at once.
  const relink = () => queue.account()?.end()
  useFavouriteMarks(show ? ['s1'] : [])
  return (
    <>
      <Pressable accessibilityLabel="Play Alpha" onPress={() => void music.play([song])} />
      <Pressable accessibilityLabel="Clear" onPress={() => void music.clear()} />
      <Pressable accessibilityLabel="Change Jellyfin user" onPress={relink} />
      {show && <FavouriteButton itemId="s1" title="Alpha" />}
      {show && <FavouriteButton itemId="s1" title="Alpha in the menu" />}
    </>
  )
}

const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
const tree = (children: ReactNode) => (
  <QueryClientProvider client={queries}>
    <MusicProvider>{children}</MusicProvider>
  </QueryClientProvider>
)

beforeEach(() => {
  globalThis.fetch = fetcher as unknown as typeof fetch
  jellyfin.held = new Set(['s1'])
  jellyfin.refuse = false
  jellyfin.gate = Promise.resolve()
  jellyfin.reads = Promise.resolve()
  jellyfin.readsFrom = {}
  mockSession.client = signIn()
})

afterEach(() => {
  queries.clear()
  jest.clearAllMocks()
})

describe('favourites', () => {
  it('shows one song the same in two places, saves a press, and puts both back with a message when Jellyfin refuses', async () => {
    await render(tree(<Page />))
    await waitFor(() => expect(selected('Favourite Alpha')).toBe(true))
    await waitFor(() => expect(selected('Favourite Alpha in the menu')).toBe(true))
    await fireEvent.press(screen.getByLabelText('Favourite Alpha in the menu'))
    await waitFor(() => expect(selected('Favourite Alpha')).toBe(false))
    await waitFor(() => expect(writes()).toEqual(['DELETE /UserFavoriteItems/s1']))
    jellyfin.refuse = true
    let answer = () => {}
    jellyfin.gate = new Promise((resolve) => (answer = resolve))
    await fireEvent.press(screen.getByLabelText('Favourite Alpha'))
    await waitFor(() => expect(selected('Favourite Alpha in the menu')).toBe(true))
    expect(notify).not.toHaveBeenCalled()
    await act(async () => answer())
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Favourites did not change', 'Jellyfin answered 500.'))
    await waitFor(() => expect(selected('Favourite Alpha')).toBe(false))
    await waitFor(() => expect(selected('Favourite Alpha in the menu')).toBe(false))
  })

  it('asks nothing unprompted about an unencrypted Jellyfin, and asks once the heart is pressed', async () => {
    mockSession.client = signIn('http://203.0.113.5:8096')
    await render(tree(<Page />))
    await waitFor(() => expect(mockSession.client?.get).toHaveBeenCalled())
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 10)))
    expect(maySendSecret).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
    expect(selected('Favourite Alpha')).toBe(false)
    // Unknown until pressed: the press asks, reads the state, then turns it.
    await fireEvent.press(screen.getByLabelText('Favourite Alpha'))
    await waitFor(() => expect(writes()).toEqual(['DELETE /UserFavoriteItems/s1']))
    expect(maySendSecret).toHaveBeenCalledWith('http://203.0.113.5:8096', 'Jellyfin sign-in')
    await waitFor(() => expect(selected('Favourite Alpha')).toBe(false))
  })

  it('turns a heart without a known state twice for two quick presses, reading it once', async () => {
    mockSession.client = signIn('http://203.0.113.5:8096')
    await render(tree(<Page />))
    await waitFor(() => expect(mockSession.client?.get).toHaveBeenCalled())
    let answer = () => {}
    jellyfin.reads = new Promise((resolve) => (answer = resolve))
    await fireEvent.press(screen.getByLabelText('Favourite Alpha'))
    await fireEvent.press(screen.getByLabelText('Favourite Alpha in the menu'))
    await act(async () => answer())
    await waitFor(() => expect(writes()).toHaveLength(2))
    await waitFor(() => expect(selected('Favourite Alpha')).toBe(true))
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 20)))
    expect(reads()).toHaveLength(1)
    // Off, then on again, in that order.
    expect(writes()).toEqual(['DELETE /UserFavoriteItems/s1', 'POST /UserFavoriteItems/s1'])
    await waitFor(() => expect(jellyfin.held.has('s1')).toBe(true))
    await waitFor(() => expect(selected('Favourite Alpha in the menu')).toBe(true))
  })

  it('leaves the password step to a press', async () => {
    mockSession.client = { get: jest.fn(async () => Promise.reject(new ApiError('invalid', 'Quick Connect is off', 409, { passwordRequired: true }))) }
    await render(tree(<Page />))
    await waitFor(() => expect(mockSession.client?.get).toHaveBeenCalled())
    expect(screen.queryByText('Connect playback to Jellyfin')).toBeNull()
    await fireEvent.press(screen.getByLabelText('Favourite Alpha'))
    await screen.findByText('Connect playback to Jellyfin')
    expect(notify).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each(['ios', 'android'] as const)('closes a song’s menu before its heart asks for the password on %s, since iOS shows no sheet over a sheet', async (os) => {
    Platform.OS = os
    mockSession.client = { get: jest.fn(async () => Promise.reject(new ApiError('invalid', 'Quick Connect is off', 409, { passwordRequired: true }))) }
    await render(tree(<SongMenu song={song} actions={{ pending: undefined, run: jest.fn(), problem: null }} />))
    await fireEvent.press(screen.getByLabelText('More for Alpha'))
    await fireEvent.press(await screen.findByLabelText('Favourite Alpha'))
    await waitFor(() => expect(screen.queryByText('Play next')).toBeNull())
    if (os === 'android') await screen.findByText('Connect playback to Jellyfin')
    // On iOS the sheet waits for the menu's onDismiss, which only a real modal sends.
    else expect(screen.queryByText('Connect playback to Jellyfin')).toBeNull()
    Platform.OS = 'ios'
  })

  it('reuses what the queue heard, follows the hearts on the lock screen, saves a press there, and stops with sign-out', async () => {
    const { rerender } = await render(tree(<Page show={false} />))
    await fireEvent.press(screen.getByLabelText('Play Alpha'))
    await waitFor(() => expect(mockEngine.load).toHaveBeenCalled())
    const [[entry]] = mockEngine.load.mock.calls[0] as unknown as [[{ id: string }]]
    await waitFor(() => expect(mockEngine.setFavourites).toHaveBeenCalledWith({ [entry.id]: true }))
    await rerender(tree(<Page />))
    await waitFor(() => expect(selected('Favourite Alpha')).toBe(true))
    // The queue asked once, with its own sign-in; the page asked nothing.
    expect(reads()).toHaveLength(1)
    expect(mockSession.client?.get).toHaveBeenCalledTimes(1)
    await act(async () => mockSubscribers.forEach((events) => events.onFavourite?.(entry.id, false)))
    await waitFor(() => expect(writes()).toEqual(['DELETE /UserFavoriteItems/s1']))
    await waitFor(() => expect(selected('Favourite Alpha in the menu')).toBe(false))
    expect(writesTo()).toEqual(['DELETE jf.example jf-token'])
    mockSession.client = null
    await rerender(tree(<Page show={false} />))
    await waitFor(() => expect(mockEngine.clear).toHaveBeenCalled())
    await act(async () => mockSubscribers.forEach((events) => events.onFavourite?.(entry.id, true)))
    expect(writes()).toHaveLength(1)
  })

  describe('accounts', () => {
    const signOut = async (rerender: (tree: ReactElement) => Promise<void>) => {
      mockSession.client = null
      await rerender(tree(<Page show={false} />))
      // As the session does when the connection changes.
      queries.clear()
    }

    it('sends nothing to the next account for a press whose read was still out when the person signed out', async () => {
      mockSession.client = signIn('http://203.0.113.5:8096', 'token-a')
      const { rerender } = await render(tree(<Page />))
      await waitFor(() => expect(mockSession.client?.get).toHaveBeenCalled())
      const read = held()
      jellyfin.readsFrom['203.0.113.5:8096'] = read.gate
      await fireEvent.press(screen.getByLabelText('Favourite Alpha'))
      await waitFor(() => expect(reads()).toHaveLength(1))
      await signOut(rerender)
      mockSession.client = signIn('https://jf-b.example', 'token-b')
      await rerender(tree(<Page />))
      await fireEvent.press(screen.getByLabelText('Play Alpha'))
      await waitFor(() => expect(selected('Favourite Alpha')).toBe(true))
      await read.release()
      await act(async () => await new Promise((resolve) => setTimeout(resolve, 20)))
      expect(writesTo()).toEqual([])
      expect(selected('Favourite Alpha')).toBe(true)
      expect(notify).not.toHaveBeenCalled()
    })

    it('lets a slow write for the last account change nothing on the next one’s screen', async () => {
      mockSession.client = signIn('https://jf-a.example', 'token-a')
      const { rerender } = await render(tree(<Page />))
      await waitFor(() => expect(selected('Favourite Alpha')).toBe(true))
      const write = held()
      jellyfin.gate = write.gate
      await fireEvent.press(screen.getByLabelText('Favourite Alpha'))
      await waitFor(() => expect(writes()).toHaveLength(1))
      await signOut(rerender)
      mockSession.client = signIn('https://jf-b.example', 'token-b')
      await rerender(tree(<Page />))
      await waitFor(() => expect(selected('Favourite Alpha')).toBe(true))
      await write.release()
      await act(async () => await new Promise((resolve) => setTimeout(resolve, 20)))
      expect(selected('Favourite Alpha')).toBe(true)
      expect(selected('Favourite Alpha in the menu')).toBe(true)
      expect(writesTo()).toEqual(['DELETE jf-a.example token-a'])
      expect(notify).not.toHaveBeenCalled()
    })

    it('drops a password step’s retry once the account it was for has ended, even after the sheet has gone', async () => {
      const submitted = held()
      mockSession.client = { get: jest.fn(async () => Promise.reject(new ApiError('invalid', 'Quick Connect is off', 409, { passwordRequired: true }))), post: jest.fn(() => submitted.gate) }
      const { rerender } = await render(tree(<Page />))
      await fireEvent.press(screen.getByLabelText('Favourite Alpha'))
      await screen.findByText('Connect playback to Jellyfin')
      await fireEvent.changeText(screen.getByLabelText('Jellyfin password'), 'secret')
      await fireEvent.press(screen.getByText('Connect'))
      const post = mockSession.client?.post
      await waitFor(() => expect(post).toHaveBeenCalled())
      await fireEvent.press(screen.getByText('Close'))
      await signOut(rerender)
      mockSession.client = signIn('https://jf-b.example', 'token-b')
      await rerender(tree(<Page />))
      await waitFor(() => expect(selected('Favourite Alpha')).toBe(true))
      await submitted.release()
      await act(async () => await new Promise((resolve) => setTimeout(resolve, 20)))
      expect(writesTo()).toEqual([])
      expect(selected('Favourite Alpha')).toBe(true)
      expect(notify).not.toHaveBeenCalled()
      expect(post?.mock.calls[0]).toEqual(['/playback/session', { password: 'secret' }, { signal: expect.any(AbortSignal) }])
    })

    it('starts hearts over for another Jellyfin user on the same connection, leaving the last one’s write out', async () => {
      mockSession.client = signIn('https://jf.example', 'token-1')
      await render(tree(<Page />))
      await waitFor(() => expect(selected('Favourite Alpha')).toBe(true))
      jellyfin.held = new Set()
      const write = held()
      jellyfin.gate = write.gate
      await fireEvent.press(screen.getByLabelText('Favourite Alpha'))
      await waitFor(() => expect(writes()).toHaveLength(1))
      // The next person has it as a favourite.
      jellyfin.held = new Set(['s1'])
      await fireEvent.press(screen.getByLabelText('Change Jellyfin user'))
      await waitFor(() => expect(selected('Favourite Alpha')).toBe(true))
      await write.release()
      await act(async () => await new Promise((resolve) => setTimeout(resolve, 20)))
      expect(selected('Favourite Alpha')).toBe(true)
      expect(selected('Favourite Alpha in the menu')).toBe(true)
      expect(notify).not.toHaveBeenCalled()
    })

    it('still saves a heart pressed just before the queue is cleared, with the queue’s sign-in', async () => {
      mockSession.client = signIn('https://jf-a.example', 'queue-token')
      await render(tree(<Page />))
      await fireEvent.press(screen.getByLabelText('Play Alpha'))
      await waitFor(() => expect(mockEngine.setFavourites).toHaveBeenCalled())
      const write = held()
      jellyfin.gate = write.gate
      mockSession.client.get.mockResolvedValue({ serverURL: 'https://jf-a.example', userId: 'u1', accessToken: 'later-token' })
      await fireEvent.press(screen.getByLabelText('Favourite Alpha'))
      await fireEvent.press(screen.getByLabelText('Clear'))
      await waitFor(() => expect(mockEngine.clear).toHaveBeenCalled())
      await write.release()
      await waitFor(() => expect(writesTo()).toEqual(['DELETE jf-a.example queue-token']))
      await waitFor(() => expect(selected('Favourite Alpha')).toBe(false))
      expect(jellyfin.held.has('s1')).toBe(false)
    })
  })
})

// A page that starts music through a press that needs the Jellyfin password, and a film that pauses music.
function StartPage() {
  const actions = useMusicActions()
  const { play, pause } = useMusic()
  return (
    <>
      <Pressable accessibilityLabel="Go" onPress={() => void actions.run('one', (signal) => play([song], { signal }))} />
      <Pressable accessibilityLabel="Film" onPress={() => void pause()} />
      {actions.problem}
    </>
  )
}

it('starts nothing when the password step was closed and a film opened before Constellarr answered', async () => {
  const submitted = held()
  mockSession.client = { ...signIn(), post: jest.fn(() => submitted.gate) }
  mockSession.client.get.mockRejectedValueOnce(new ApiError('invalid', 'Quick Connect is off', 409, { passwordRequired: true }))
  await render(tree(<StartPage />))
  await fireEvent.press(screen.getByLabelText('Go'))
  await screen.findByText('Connect playback to Jellyfin')
  await fireEvent.changeText(screen.getByLabelText('Jellyfin password'), 'secret')
  await fireEvent.press(screen.getByText('Connect'))
  await waitFor(() => expect(mockSession.client?.post).toHaveBeenCalled())
  await fireEvent.press(screen.getByText('Close'))
  await fireEvent.press(screen.getByLabelText('Film'))
  await submitted.release()
  await act(async () => await new Promise((resolve) => setTimeout(resolve, 20)))
  expect(mockEngine.load).not.toHaveBeenCalled()
})
