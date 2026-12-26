import { useQuery } from '@tanstack/react-query'

import { getTitle } from '@/api/discovery'
import { useApi, useSession } from '@/session/session'

const hour = 3_600_000

// A title's wide artwork. The library keeps only posters, so this asks TMDB through the server by IMDb id; without an answer the
// page keeps its poster. Artwork does not change with the library, so no event refetches it.
export function useBackdrop(type: 'movie' | 'tv', imdbId: string | undefined) {
  const client = useApi()
  const allowed = useSession().can('library.read')
  return useQuery({
    queryKey: ['artwork', type, imdbId],
    queryFn: ({ signal }) => getTitle(client, type, { imdb: imdbId! }, signal).then((view) => view.backdrop || view.card.backdrop),
    enabled: allowed && /^tt\d+$/.test(imdbId ?? ''),
    staleTime: Infinity,
    gcTime: hour,
    retry: false,
  }).data
}
