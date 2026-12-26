import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'

import { approveRequest, type MediaRequest } from '@/api/requests'
import { describeApproval, requestLibraryHref } from '@/features/activity/requests'
import { useApi, useSession } from '@/session/session'
import { confirm, notify } from '@/ui/confirm'
import { describeError } from '@/ui/errors'
import { seasonScope } from '@/ui/request-status'
import { routes } from '@/ui/routes'

// Approves a request from its page or from Activity, after saying what the server will do. pending is the request being decided.
export function useApproval() {
  const client = useApi()
  const queries = useQueryClient()
  const router = useRouter()
  const { can } = useSession()
  const [pending, setPending] = useState<string>()
  // Writes go through the mutation cache, so a 401 or 403 makes the session check the account again.
  const action = useMutation({ mutationFn: ({ request, manual }: { request: MediaRequest; manual: boolean }) => approveRequest(client, request, manual) })
  const mayChoose = (request: MediaRequest) => request.mediaType !== 'music' && can('library.read') && can('library.write')

  // request is the snapshot the dialog describes, so a live refresh while the alert is open cannot silently widen approval.
  const approve = async (request: MediaRequest, manual = false) => {
    const picking = manual || !!request.delivery.approval?.manual
    setPending(request.id)
    await confirm({
      title: `Approve ${request.title}?`,
      message: describeApproval(request, manual),
      confirmLabel: 'Approve',
      destructive: false,
      action: async () => {
        try {
          const approved = await action.mutateAsync({ request, manual })
          void queries.invalidateQueries({ queryKey: ['explore'] })
          void queries.invalidateQueries({ queryKey: [request.mediaType === 'movie' ? 'movies' : request.mediaType] })
          if (approved.deferredSeasons?.length) notify('Approved', `${seasonScope(approved.deferredSeasons)} could not load yet. The server will try again later.`)
          if (picking && mayChoose(request) && requestLibraryHref(approved)) {
            const { libraryId: id, seasons = [], deferredSeasons } = approved
            const single = seasons.length === 1 && !deferredSeasons?.length
            router.push(routes.manage(request.mediaType === 'movie' ? { kind: 'movie', id } : single ? { kind: 'season', id, season: seasons[0] } : { kind: 'series', id }, { releases: true }))
          }
        } catch (error) {
          notify('Approve failed', describeError(error).note)
        } finally {
          await queries.invalidateQueries({ queryKey: ['requests'] })
        }
      },
    })
    setPending(undefined)
  }
  return { approve, pending, mayChoose }
}
