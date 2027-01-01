import { createClient } from '@/api/client'
import { erasesFiles, firingAlerts } from '@/api/operations'

function server(status: number, answer: unknown) {
  const urls: string[] = []
  const fetcher = jest.fn(async (url: string) => {
    urls.push(url)
    return new Response(answer === undefined ? '' : JSON.stringify(answer), { status })
  }) as unknown as typeof fetch
  return { urls, client: createClient({ serverURL: 'http://nas:8080', token: 'ctlr' }, fetcher) }
}

it('keeps only enabled alerts that are firing', async () => {
  const alert = { name: 'job_stuck', enabled: true, severity: 'warning', firing: true, value: 2, message: '2 jobs have not progressed for more than 120 minutes.' }
  const { client, urls } = server(200, { alerts: [alert, { ...alert, name: 'db_health', firing: false }, { ...alert, name: 'provider_failures', enabled: false }], generatedAt: '2026-12-07T10:00:00Z' })
  expect(await firingAlerts(client)).toEqual([alert])
  expect(urls).toEqual(['http://nas:8080/api/v1/operations/alerts'])
})

it('treats a missing alert list as none', async () => {
  const { client } = server(200, { alerts: null })
  expect(await firingAlerts(client)).toEqual([])
})

it.each([
  ['v0.1.0-alpha.20', true],
  ['v0.1.0-alpha.121', true],
  ['0.1.0', true],
  ['v0.1.0-beta.1', true],
  ['v0.2.0-alpha.1', true],
  ['v1.0.0', true],
  ['v0.1.0-alpha.19', false],
  ['v0.1.0-alpha.9', false],
  // Built from source between the two releases, so it may not have the change.
  ['v0.1.0-alpha.19-3-g6d5ed015', false],
  ['v0.0.9', false],
  ['dev', false],
  ['', false],
])('knows whether %j erases files', (version, erases) => {
  expect(erasesFiles(version)).toBe(erases)
})
