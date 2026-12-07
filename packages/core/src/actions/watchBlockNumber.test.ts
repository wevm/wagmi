import { config, testClient, wait } from '@wagmi/test'
import { expect, test, vi } from 'vitest'

import type { Config } from '../createConfig.js'
import { watchBlockNumber } from './watchBlockNumber.js'

test('default', async () => {
  const blockNumbers: bigint[] = []
  const unwatch = watchBlockNumber(config, {
    onBlockNumber(blockNumber) {
      blockNumbers.push(blockNumber)
    },
  })

  await testClient.mainnet.mine({ blocks: 1 })
  await wait(100)
  await testClient.mainnet.mine({ blocks: 1 })
  await wait(100)
  await testClient.mainnet.mine({ blocks: 1 })

  await vi.waitUntil(() => blockNumbers.length === 3, { timeout: 10_000 })
  expect(blockNumbers.length).toBe(3)

  unwatch()
  await wait(100)
})

test('cleans up the active watcher after connected chain switches', async () => {
  const stop = [vi.fn(), vi.fn(), vi.fn()]
  const unsubscribe = vi.fn()
  let changeChain: ((chainId: number) => void) | undefined
  const getClient = vi.fn(({ chainId }: { chainId?: number }) => ({
    watchBlockNumber: () => stop[(chainId ?? 1) - 1]!,
  }))
  const mockConfig = {
    _internal: { syncConnectedChain: true },
    getClient,
    subscribe: (_selector: unknown, listener: (chainId: number) => void) => {
      changeChain = listener
      return unsubscribe
    },
  } as unknown as Config

  const unwatch = watchBlockNumber(mockConfig, { onBlockNumber: vi.fn() })
  changeChain!(2)
  changeChain!(3)
  expect(stop[0]).toHaveBeenCalledTimes(1)
  expect(stop[1]).toHaveBeenCalledTimes(1)
  expect(stop[2]).not.toHaveBeenCalled()
  unwatch()
  unwatch()
  expect(stop[2]).toHaveBeenCalledTimes(1)
  expect(unsubscribe).toHaveBeenCalledTimes(1)
})
