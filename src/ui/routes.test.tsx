import { router, Stack, useLocalSearchParams } from 'expo-router'
// The step native linking applies to the URL redirectSystemPath returns; renderRouter's initialUrl skips it.
import { extractExpoPathFromURL } from 'expo-router/build/fork/extractPathFromURL'
import { act, getMockContext, renderRouter, testRouter } from 'expo-router/testing-library'

import * as nativeIntent from '@/app/+native-intent'
import { parseLink } from '@/session/setup'
import * as tabs from '@/app/(tabs)/_layout'
import * as tabStack from '@/app/(tabs)/(home,explore,library,downloads,more)/_layout'
import { jobReleasesHref, routes } from '@/ui/routes'

// The layouts hold the music bar, which needs the music engine; routing does not.
jest.mock('@/features/music/mini-player', () => ({ MusicBar: () => null, MusicAccessory: () => null, usesAccessory: false }))
jest.mock('@/player', () => ({ useMusicQueued: () => false }))

// The app's real route files with empty screens, and the real tab and stack layouts.
const files = getMockContext('src/app').keys()
const empty = () => null
const context = Object.fromEntries(files.map((f) => [f.replace(/^\.\/|\.tsx?$/g, ''), empty]))
Object.assign(context, {
  '_layout': () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': tabs,
  '(tabs)/(home,explore,library,downloads,more)/_layout': tabStack,
  '+native-intent': nativeIntent,
  'now-playing/_layout': () => <Stack />,
  connect: function Connect() {
    linked = parseLink(useLocalSearchParams())
    return null
  },
})
let linked: ReturnType<typeof parseLink> = null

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
    ['/downloads', '(downloads)', ['downloads/index']],
    ['/more', '(more)', ['more/index']],
    ['/calendar', '(more)', ['more/index', 'calendar/index']],
    ['/movies/7', '(library)', ['library/index', 'movies/[id]']],
    ['/explore/movie/603', '(explore)', ['explore/index', 'explore/[type]/[tmdbId]']],
    ['/requests/4', '(more)', ['more/index', 'requests/[id]']],
    ['/downloads/policy', '(downloads)', ['downloads/index', 'downloads/policy']],
    ['/downloads/torrent/abc', '(downloads)', ['downloads/index', 'downloads/[protocol]/[id]']],
    ['constellarr://movies/7', '(library)', ['library/index', 'movies/[id]']],
    ['constellarr://requests/4?__expo_disable_fab=1', '(more)', ['more/index', 'requests/[id]']],
    // A development build's launcher wraps the link it was asked to open.
    [`constellarr://expo-development-client/?url=${encodeURIComponent('http://10.0.0.5:8081/--/movies/7')}`, '(library)', ['library/index', 'movies/[id]']],
    [`constellarr://open?__expo_url=${encodeURIComponent('http://10.0.0.5:8081/--/downloads/usenet/12')}`, '(downloads)', ['downloads/index', 'downloads/[protocol]/[id]']],
    [`constellarr://expo-development-client/?url=${encodeURIComponent('http://10.0.0.5:8081')}`, '(home)', ['index']],
    // Now Playing shows this phone's queue, so no link opens it.
    ['/now-playing', '(home)', ['index']],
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

    await act(() => router.navigate('/more'))
    await testRouter.push('/calendar')
    await testRouter.push('/movies/7')
    expect(state()).toEqual({ tab: '(more)', stack: ['more/index', 'calendar/index', 'movies/[id]'] })

    await act(() => router.navigate('/downloads'))
    await testRouter.push('/downloads/policy')
    await testRouter.push('/downloads/usenet/12')
    expect(state()).toEqual({ tab: '(downloads)', stack: ['downloads/index', 'downloads/policy', 'downloads/[protocol]/[id]'] })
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

    await act(() => router.navigate('/more'))
    await testRouter.push('/now-playing')
    await act(() => {
      router.back()
      router.push(routes.artist('2'))
    })
    expect(state()).toEqual({ tab: '(more)', stack: ['more/index', 'music/artists/[id]'] })
  })
})

describe('jobReleasesHref', () => {
  it('opens the release picker on the matching movie, album, season, episode, or series route', () => {
    expect(jobReleasesHref({ mediaType: 'movie', libraryId: 'm1' })).toEqual({ pathname: '/movies/[id]', params: { id: 'm1', releases: '1' } })
    expect(jobReleasesHref({ mediaType: 'music', libraryId: 'a1' })).toEqual({ pathname: '/music/albums/[id]', params: { id: 'a1', releases: '1' } })
    expect(jobReleasesHref({ mediaType: 'tv', libraryId: 's1', episodes: [{ season: 2, episode: 4 }] })).toEqual({
      pathname: '/tv/[id]/season/[season]',
      params: { id: 's1', season: '2', releases: '1', episode: '4' },
    })
    expect(jobReleasesHref({ mediaType: 'tv', libraryId: 's1', episodes: [{ season: 2, episode: 1 }, { season: 2, episode: 2 }] })).toEqual({
      pathname: '/tv/[id]/season/[season]',
      params: { id: 's1', season: '2', releases: '1' },
    })
    expect(jobReleasesHref({ mediaType: 'tv', libraryId: 's1', episodes: [{ season: 1, episode: 1 }, { season: 2, episode: 1 }] })).toEqual({
      pathname: '/tv/[id]',
      params: { id: 's1', releases: '1' },
    })
    expect(jobReleasesHref({ mediaType: 'tv', libraryId: 's1' })).toEqual({ pathname: '/tv/[id]', params: { id: 's1', releases: '1' } })
  })

  it('pushes release-picker recovery links inside the Downloads tab', async () => {
    const state = await at('/downloads')
    await act(() => router.push(jobReleasesHref({ mediaType: 'tv', libraryId: 's1', episodes: [{ season: 2, episode: 4 }] })))
    expect(state()).toEqual({ tab: '(downloads)', stack: ['downloads/index', 'tv/[id]/season/[season]'] })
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
