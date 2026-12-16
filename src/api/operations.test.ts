import { createClient } from '@/api/client'
import { firingAlerts } from '@/api/operations'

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
