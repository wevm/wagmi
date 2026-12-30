import { QueryClient, VUE_QUERY_CLIENT } from '@tanstack/vue-query'
import { expect, onTestFinished, test } from 'vitest'
import { computed, createApp, effectScope, ref } from 'vue'

import { useQuery } from './query.js'

test('queryKey tracks reactive query options', () => {
  const client = new QueryClient()
  const app = createApp({}).provide(VUE_QUERY_CLIENT, client)
  const scope = effectScope()
  onTestFinished(() => {
    scope.stop()
    client.clear()
  })

  const id = ref(1)
  const queryKey = app.runWithContext(() =>
    scope.run(() => {
      const result = useQuery(
        computed(() => ({
          enabled: false,
          queryKey: ['test', id.value],
          queryFn: () => id.value,
        })),
      )
      return computed(() => result.queryKey)
    }),
  )

  expect(queryKey?.value).toEqual(['test', 1])

  id.value = 2

  expect(queryKey?.value).toEqual(['test', 2])
})
