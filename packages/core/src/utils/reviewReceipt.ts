import type { Hash } from 'viem'

import { getConnection } from '../actions/getConnection.js'
import { watchChainId } from '../actions/watchChainId.js'
import { watchConnection } from '../actions/watchConnection.js'
import type { Config } from '../createConfig.js'

/**
 * In-memory, single-use receipt for a previously reviewed transaction digest.
 * This is an application reference, not a signing or authorization API. The
 * caller must derive the digest from the exact finalized payload and enforce
 * human consent independently.
 */
export function createReviewReceipt(
  config: Config,
  parameters: {
    digest: Hash
    validForMs: number
    now?: (() => number) | undefined
  },
) {
  const { digest, validForMs, now = () => performance.now() } = parameters
  if (
    !/^0x[0-9a-fA-F]{64}$/.test(digest) ||
    !Number.isSafeInteger(validForMs) ||
    validForMs < 1 ||
    validForMs > 300_000
  )
    throw new Error('Invalid review receipt parameters')
  const connection = getConnection(config)
  if (
    connection.status !== 'connected' ||
    !connection.address ||
    !connection.connector ||
    connection.chainId !== config.state.chainId
  )
    throw new Error('A matching active wallet connection is required')
  const account = connection.address.toLowerCase()
  const chainId = connection.chainId
  const connectorUid = connection.connector.uid
  const issuedAt = now()
  if (!Number.isFinite(issuedAt)) throw new Error('Invalid review clock')

  let consumed = false
  let invalidated = false
  const invalidate = () => { invalidated = true }
  const stopConnection = watchConnection(config, { onChange: invalidate })
  const stopChain = watchChainId(config, { onChange: invalidate })

  function dispose() {
    if (consumed) return
    consumed = true
    stopConnection()
    stopChain()
  }

  return {
    /**
     * Consume on the first attempted use, including a mismatch. This does not
     * trigger a wallet action; the application must initiate it separately.
     */
    consume(candidateDigest: Hash) {
      if (consumed) return false
      try {
        const current = getConnection(config)
        const elapsed = now() - issuedAt
        return (
          !invalidated &&
          Number.isFinite(elapsed) &&
          elapsed >= 0 &&
          elapsed < validForMs &&
          candidateDigest.toLowerCase() === digest.toLowerCase() &&
          current.status === 'connected' &&
          current.address?.toLowerCase() === account &&
          current.chainId === chainId &&
          current.chainId === config.state.chainId &&
          current.connector?.uid === connectorUid
        )
      } finally {
        dispose()
      }
    },
    dispose,
  }
}
