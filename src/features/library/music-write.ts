import { useQueryClient } from '@tanstack/react-query'
import { Alert } from 'react-native'

import { describeError } from '@/ui/errors'

// After a music write: refetch what is on screen (resolving once it has) and say why a write failed.
export function useMusicWrite() {
  const queryClient = useQueryClient()
  return {
    settle: () => queryClient.invalidateQueries({ queryKey: ['music'] }),
    fail: (error: unknown) => {
      const problem = describeError(error)
      Alert.alert(problem.title, problem.note)
    },
  }
}
