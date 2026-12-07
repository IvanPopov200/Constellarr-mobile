// A link from outside the app has no current tab, so a shared detail page opens in the tab that owns it.
const owners: Record<string, string> = {
  movies: '(library)',
  tv: '(library)',
  music: '(library)',
  explore: '(more)',
  requests: '(more)',
  downloads: '(downloads)',
}

export function redirectSystemPath({ path }: { path: string, initial: boolean }) {
  const [, rest] = path.match(/^(?:[a-z][\w+.-]*:\/\/)?\/?(.*)$/i)!
  const owner = owners[rest.split(/[/?#]/)[0]]
  return owner ? `/${owner}/${rest}` : path
}
