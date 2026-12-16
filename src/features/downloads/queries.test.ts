import { staleAfter } from '@/api/query-keys'
import { refetchEnabled } from '@/features/downloads/queries'

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }))

describe('refetchEnabled', () => {
  it('skips a query the account may not read, such as storage without settings.read', async () => {
    const allowed = { isEnabled: true, refetch: jest.fn() }
    const storage = { isEnabled: false, refetch: jest.fn() }
    await refetchEnabled(allowed as never, storage as never)
    expect(allowed.refetch).toHaveBeenCalled()
    expect(storage.refetch).not.toHaveBeenCalled()
  })
})

describe('staleAfter', () => {
  it('refreshes transfers when the library changes, so a finished import leaves Importing', () => {
    for (const topic of ['movies', 'tv', 'music'] as const) expect(staleAfter[topic]).toEqual(expect.arrayContaining(['downloads', 'torrents']))
  })
})
