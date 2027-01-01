import { router, Stack, useLocalSearchParams } from 'expo-router'
// The step native linking applies to the URL redirectSystemPath returns; renderRouter's initialUrl skips it.
import { extractExpoPathFromURL } from 'expo-router/build/fork/extractPathFromURL'
import { act, getMockContext, renderRouter, testRouter } from 'expo-router/testing-library'

import * as nativeIntent from '@/app/+native-intent'
import { parseLink } from '@/session/setup'
import * as tabs from '@/app/(tabs)/_layout'
import * as tabStack from '@/app/(tabs)/(home,explore,library,music,activity)/_layout'
import { useLeaveRemoved } from '@/ui/navigation'
import { jobReleasesHref, routes } from '@/ui/routes'

// The layouts hold the music bar, which needs the music engine; routing does not.
jest.mock('@/features/music/mini-player', () => ({ MusicBar: () => null, MusicAccessory: () => null, usesAccessory: false }))
jest.mock('@/player', () => ({ useMusicQueued: () => false }))
jest.mock('@/ui/needs-you', () => ({ useNeedsYou: () => ({ waiting: { count: 0 } }) }))

// The app's real route files with empty screens, and the real tab and stack layouts.
const files = getMockContext('src/app').keys()
const empty = () => null
const context = Object.fromEntries(files.map((f) => [f.replace(/^\.\/|\.tsx?$/g, ''), empty]))
Object.assign(context, {
  '_layout': () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': tabs,
  '(tabs)/(home,explore,library,music,activity)/_layout': tabStack,
  '+native-intent': nativeIntent,
  'now-playing/_layout': () => <Stack />,
  manage: function Manage() {
    leave = useLeaveRemoved()
    return null
  },
  connect: function Connect() {
    linked = parseLink(useLocalSearchParams())
    return null
  },
})
let linked: ReturnType<typeof parseLink> = null
let leave: (id: string) => void

// A URL handed to the app as native linking routes it: through +native-intent, then reduced to a path.
const opened = (url: string) => `/${extractExpoPathFromURL([], nativeIntent.redirectSystemPath({ path: url, initial: true }))}`

// The tab is the group after (tabs); the stack is every screen in that tab, root first.
async function at(url: string) {
  const screen = await renderRouter(context, { initialUrl: opened(url) })
  return () => {
    let tabs = screen.getRouterState()!
    while (tabs.routes[tabs.index ?? 0].name !== '(tabs)') tabs = tabs.routes[tabs.index ?? 0].state!
    tabs = tabs.routes[tabs.index ?? 0].state!
    const tab = tabs.routes[tabs.index ?? 0]
    return { tab: tab.name, stack: tab.state?.routes.map((r) => r.name) }
  }
}

describe('tab routes', () => {
  it.each([
    ['/', '(home)', ['index']],
    ['/explore', '(explore)', ['explore/index']],
    ['/library', '(library)', ['library/index']],
    ['/music', '(music)', ['music/index']],
    ['/activity', '(activity)', ['activity/index']],
    ['/downloads', '(activity)', ['activity/index', 'downloads/index']],
    ['/calendar', '(activity)', ['activity/index', 'calendar/index']],
    ['/music/albums', '(music)', ['music/index', 'music/albums/index']],
    ['/music/albums/5', '(music)', ['music/index', 'music/albums/[id]']],
    ['/movies/7', '(library)', ['library/index', 'movies/[id]']],
    ['/explore/movie/603', '(explore)', ['explore/index', 'explore/[type]/[tmdbId]']],
    ['/requests/4', '(activity)', ['activity/index', 'requests/[id]']],
    ['/downloads/policy', '(activity)', ['activity/index', 'downloads/policy']],
    ['/downloads/torrent/abc', '(activity)', ['activity/index', 'downloads/[protocol]/[id]']],
    ['constellarr://movies/7', '(library)', ['library/index', 'movies/[id]']],
    ['constellarr://requests/4?__expo_disable_fab=1', '(activity)', ['activity/index', 'requests/[id]']],
    // A development build's launcher wraps the link it was asked to open.
    [`constellarr://expo-development-client/?url=${encodeURIComponent('http://10.0.0.5:8081/--/movies/7')}`, '(library)', ['library/index', 'movies/[id]']],
    [`constellarr://open?__expo_url=${encodeURIComponent('http://10.0.0.5:8081/--/downloads/usenet/12')}`, '(activity)', ['activity/index', 'downloads/[protocol]/[id]']],
    [`constellarr://expo-development-client/?url=${encodeURIComponent('http://10.0.0.5:8081')}`, '(home)', ['index']],
    // Now Playing shows this phone's queue and the sheets belong to the page under them, so no link opens them.
    ['/now-playing', '(home)', ['index']],
    ['/account', '(home)', ['index']],
    ['/manage?kind=movie&id=7', '(home)', ['index']],
    ['constellarr://now-playing/queue', '(home)', ['index']],
  ])('a cold link to %s opens %s', async (url, tab, stack) => {
    const state = await at(url)
    expect(state()).toEqual({ tab, stack })
  })

  it('keeps pushed detail screens in the tab that pushed them', async () => {
    const state = await at('/library')
    await testRouter.push('/tv/3')
    await testRouter.push('/tv/3/season/1')
    await testRouter.push('/tv/3/episode/9')
    expect(state()).toEqual({ tab: '(library)', stack: ['library/index', 'tv/[id]', 'tv/[id]/season/[season]', 'tv/[id]/episode/[episodeId]'] })

    await act(() => router.navigate('/explore'))
    await testRouter.push('/explore/tv/1399')
    expect(state()).toEqual({ tab: '(explore)', stack: ['explore/index', 'explore/[type]/[tmdbId]'] })

    await act(() => router.navigate('/activity'))
    await testRouter.push('/calendar')
    await testRouter.push('/movies/7')
    expect(state()).toEqual({ tab: '(activity)', stack: ['activity/index', 'calendar/index', 'movies/[id]'] })

    await act(() => router.navigate('/music'))
    await testRouter.push('/music/albums')
    await testRouter.push('/music/albums/5')
    expect(state()).toEqual({ tab: '(music)', stack: ['music/index', 'music/albums/index', 'music/albums/[id]'] })
  })
})

describe('Now Playing', () => {
  it('opens the album and artist links in the tab under the sheet', async () => {
    const state = await at('/library')
    await testRouter.push('/now-playing')
    await testRouter.push('/now-playing/queue')
    await act(() => router.back())
    await act(() => {
      router.back()
      router.push(routes.album('5'))
    })
    expect(state()).toEqual({ tab: '(library)', stack: ['library/index', 'music/albums/[id]'] })

    await act(() => router.navigate('/activity'))
    await testRouter.push('/now-playing')
    await act(() => {
      router.back()
      router.push(routes.artist('2'))
    })
    expect(state()).toEqual({ tab: '(activity)', stack: ['activity/index', 'music/artists/[id]'] })
  })
})

describe('jobReleasesHref', () => {
  it('opens the release picker for the movie, album, episode, season or series a download was for', () => {
    const manage = (params: Record<string, string>) => ({ pathname: '/manage', params: { ...params, releases: '1' } })
    expect(jobReleasesHref({ mediaType: 'movie', libraryId: 'm1' })).toEqual(manage({ kind: 'movie', id: 'm1' }))
    expect(jobReleasesHref({ mediaType: 'music', libraryId: 'a1' })).toEqual(manage({ kind: 'album', id: 'a1' }))
    expect(jobReleasesHref({ mediaType: 'tv', libraryId: 's1', episodes: [{ season: 2, episode: 4 }] })).toEqual(manage({ kind: 'season', id: 's1', season: '2', episode: '4' }))
    expect(jobReleasesHref({ mediaType: 'tv', libraryId: 's1', episodes: [{ season: 2, episode: 1 }, { season: 2, episode: 2 }] })).toEqual(manage({ kind: 'season', id: 's1', season: '2' }))
    expect(jobReleasesHref({ mediaType: 'tv', libraryId: 's1', episodes: [{ season: 1, episode: 1 }, { season: 2, episode: 1 }] })).toEqual(manage({ kind: 'series', id: 's1' }))
    expect(jobReleasesHref({ mediaType: 'tv', libraryId: 's1' })).toEqual(manage({ kind: 'series', id: 's1' }))
  })

  it('rises over the page it was opened from, which stays where it was', async () => {
    const state = await at('/downloads')
    await act(() => router.push(jobReleasesHref({ mediaType: 'tv', libraryId: 's1', episodes: [{ season: 2, episode: 4 }] })))
    await act(() => router.back())
    expect(state()).toEqual({ tab: '(activity)', stack: ['activity/index', 'downloads/index'] })
  })
})

describe('removing a title from its sheet', () => {
  it('closes every page of it in that tab, and nothing under them', async () => {
    const state = await at('/library')
    await testRouter.push('/movies/7')
    await testRouter.push('/tv/s1')
    await testRouter.push('/tv/s1/season/1')
    await act(() => router.push(routes.manage({ kind: 'series', id: 's1' })))
    await act(() => leave('s1'))
    expect(state()).toEqual({ tab: '(library)', stack: ['library/index', 'movies/[id]'] })
  })

  it('stays on a page that is about something else', async () => {
    const state = await at('/downloads')
    await act(() => router.push(routes.manage({ kind: 'movie', id: '7' })))
    await act(() => leave('7'))
    expect(state()).toEqual({ tab: '(activity)', stack: ['activity/index', 'downloads/index'] })
  })
})

describe('Connect a phone links', () => {
  // The web app's pairingLink in Constellarr/frontend/src/lib/companion.ts.
  const pairingLink = (serverURL: string, code: string) => `constellarr://connect?server=${encodeURIComponent(serverURL)}&code=${encodeURIComponent(code)}`

  it.each(['http://192.168.1.10:8080', 'https://nas.example.com/Media&Archive', 'https://nas.example.com/a=b+c%C3%A9d', 'http://[fe80::1]:8080/100%25'])(
    'bring %s to the pairing screen exactly as the web app encoded it',
    async (serverURL) => {
      linked = null
      await renderRouter(context, { initialUrl: opened(pairingLink(serverURL, 'ABCD-EF23')) })
      expect(linked).toEqual({ value: { serverURL, code: 'ABCDEF23' } })
    },
  )

  it('survives a development launcher wrapping the link', async () => {
    linked = null
    const link = pairingLink('https://nas.example.com/Media&Archive', 'ABCD')
    await renderRouter(context, { initialUrl: opened(`constellarr://expo-development-client/?url=${encodeURIComponent(link)}`) })
    expect(linked).toEqual({ value: { serverURL: 'https://nas.example.com/Media&Archive', code: 'ABCD' } })
  })
})
