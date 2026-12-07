import { router, Stack } from 'expo-router'
import { act, getMockContext, renderRouter, testRouter } from 'expo-router/testing-library'

import * as nativeIntent from '@/app/+native-intent'
import * as tabs from '@/app/(tabs)/_layout'
import * as tabStack from '@/app/(tabs)/(home,library,downloads,calendar,more)/_layout'

// The app's real route files with empty screens, and the real tab and stack layouts.
const files = getMockContext('src/app').keys()
const empty = () => null
const context = Object.fromEntries(files.map((f) => [f.replace(/^\.\/|\.tsx?$/g, ''), empty]))
Object.assign(context, {
  '_layout': () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': tabs,
  '(tabs)/(home,library,downloads,calendar,more)/_layout': tabStack,
  '+native-intent': nativeIntent,
})

// The tab is the group after (tabs); the stack is every screen in that tab, root first.
async function at(url: string) {
  const screen = await renderRouter(context, { initialUrl: url })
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
    ['/library', '(library)', ['library/index']],
    ['/downloads', '(downloads)', ['downloads/index']],
    ['/calendar', '(calendar)', ['calendar/index']],
    ['/more', '(more)', ['more/index']],
    ['/movies/7', '(library)', ['library/index', 'movies/[id]']],
    ['/explore/movie/603', '(more)', ['more/index', 'explore/[type]/[tmdbId]']],
    ['/requests/4', '(more)', ['more/index', 'requests/[id]']],
    ['/downloads/torrent/abc', '(downloads)', ['downloads/index', 'downloads/[protocol]/[id]']],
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

    await act(() => router.navigate('/calendar'))
    await testRouter.push('/movies/7')
    expect(state()).toEqual({ tab: '(calendar)', stack: ['calendar/index', 'movies/[id]'] })

    await act(() => router.navigate('/more'))
    await testRouter.push('/explore')
    await testRouter.push('/explore/tv/1399')
    expect(state()).toEqual({ tab: '(more)', stack: ['more/index', 'explore/index', 'explore/[type]/[tmdbId]'] })

    await act(() => router.navigate('/downloads'))
    await testRouter.push('/downloads/usenet/12')
    expect(state()).toEqual({ tab: '(downloads)', stack: ['downloads/index', 'downloads/[protocol]/[id]'] })
  })
})
