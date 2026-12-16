import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { createClient } from '@/api/client'

import { SubtitlesSection } from './subtitles-section'

const mockFetch = jest.fn(async (url: string) => {
  const data = url.includes('/jobs') ? [
    { id: 'a', videoKind: 'movie', videoId: '1', kind: 'sync', status: 'running', progress: 42, detail: 'Aligning cues' },
    { id: 'b', videoKind: 'episode', videoId: '1', kind: 'translate', status: 'running', progress: 10, detail: 'Unrelated' },
  ] : { outputs: [{ id: 'preview', language: 'en', status: 'pending' }] }
  return new Response(JSON.stringify(data))
})
const mockClient = createClient({ serverURL: 'http://nas:8080', token: 't' }, mockFetch as unknown as typeof fetch)
let mockReadable = true
jest.mock('@/ui/pulse', () => ({ Pulse: () => null }))
jest.mock('@/session/session', () => ({ useApi: () => mockClient, useSession: () => ({ can: () => mockReadable }) }))
jest.mock('./title-parts', () => ({ Section: ({ children }: { children: ReactNode }) => children }))
jest.mock('@/session/live', () => ({ usePollInterval: () => false }))
jest.mock('expo-router', () => ({ useRouter: () => ({}) }))

it('monitors only this video and hides cached jobs after a permission change', async () => {
  const queries = new QueryClient()
  const page = () => <QueryClientProvider client={queries}><SubtitlesSection kind="movie" id="1" /></QueryClientProvider>
  const view = await render(page())
  await screen.findByText('Subtitle timing')
  expect(screen.getByText(/42% · Aligning cues/)).toBeTruthy()
  expect(screen.getByText(/Awaiting review/)).toBeTruthy()
  expect(screen.queryByText(/Unrelated/)).toBeNull()
  expect(screen.queryAllByRole('button')).toHaveLength(0)
  mockReadable = false
  await view.rerender(page())
  expect(screen.queryByText('Subtitle timing')).toBeNull()
  expect(mockFetch).toHaveBeenCalledTimes(2)
  queries.clear()
})
