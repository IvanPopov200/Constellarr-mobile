import { unwrapDevLaunchURL } from 'expo-linking'

// A link from outside the app has no current tab, so a shared detail page opens in the tab that owns it.
const owners: Record<string, string> = {
  movies: '(library)',
  tv: '(library)',
  music: '(music)',
  explore: '(explore)',
  activity: '(activity)',
  calendar: '(activity)',
  requests: '(activity)',
  downloads: '(activity)',
}

// The route a link names: after a development launcher's /--/ (http://10.0.0.5:8081/--/movies/7), after the scheme
// (constellarr://movies/7), or the path itself. A launcher link to its server alone names none and is left to Expo Router.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  const [, rest] = unwrapDevLaunchURL(path).match(/^(?:[a-z][\w+.-]*:\/\/[^/?#]*\/--\/|[a-z][\w+.-]*:\/\/\/?|\/)?(.*)$/is)!
  const [, first, query = ''] = rest.match(/^([^/?#]*)[^?#]*(\?[^#]*)?/)!
  // Expo Router decodes a link's query before splitting it, cutting an address holding & short, and useLocalSearchParams
  // decodes each value again; an internal path is split first, so its values go on encoded twice to arrive as sent.
  if (first === 'connect' && !path.startsWith('/')) {
    const params = [...new URLSearchParams(query)].map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(encodeURIComponent(value))}`)
    return `/connect${params.length ? `?${params.join('&')}` : ''}`
  }
  // Now Playing belongs to the queue on this phone, and the other sheets to the page under them, so a link to one opens Home.
  if (['now-playing', 'account', 'manage'].includes(first)) return '/'
  return owners[first] ? `/${owners[first]}/${rest}` : path
}
