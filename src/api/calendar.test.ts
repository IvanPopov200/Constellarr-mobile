import { createClient } from '@/api/client'
import { getCalendar } from '@/api/calendar'

const view = {
  entries: [{ id: 'tv-tt1', mediaType: 'tv', source: 'tv', title: 'The Show', subtitle: 'S01E02 Pilot', date: '2026-12-08', year: 0, poster: '', libraryId: 's1', status: 'wanted', season: 1, episode: 2 }],
  sources: [{ id: 'music', mediaType: 'music', available: false }],
  from: '2026-12-07',
  to: '2027-01-03',
}

const answering = (status: number, body: unknown) => jest.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

describe('getCalendar', () => {
  it('asks for an inclusive range of days and returns the view as sent', async () => {
    const fetcher = answering(200, view)
    await expect(getCalendar(createClient({ serverURL: 'http://nas:8080', token: 't' }, fetcher), '2026-12-07', '2027-01-03')).resolves.toEqual(view)
    expect(fetcher).toHaveBeenCalledWith('http://nas:8080/api/v1/calendar?from=2026-12-07&to=2027-01-03', expect.objectContaining({ method: 'GET' }))
  })

  it('passes on the server’s reason for refusing a range', async () => {
    const fetcher = answering(400, { error: 'invalid: choose a range of at most 730 days' })
    await expect(getCalendar(createClient({ serverURL: 'http://nas', token: 't' }, fetcher), '2026-01-01', '2029-01-01')).rejects.toMatchObject({ kind: 'invalid', message: 'invalid: choose a range of at most 730 days' })
  })
})
