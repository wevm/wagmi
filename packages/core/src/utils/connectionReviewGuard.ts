import type { Config } from '../createConfig.js'
import { getConnection } from '../actions/getConnection.js'
import { watchConnection } from '../actions/watchConnection.js'
import { watchChainId } from '../actions/watchChainId.js'

/**
 * Reference lifecycle for an application that reviews a simulated transaction.
 * This is not a signing API. The caller owns the reviewed request bytes and
 * must compare them again before initiating a separate wallet action.
 */
export function createConnectionReviewGuard(config: Config) {
  let generation = 0
  let disposed = false
  const invalidate = () => {
    generation += 1
  }
  const stopConnection = watchConnection(config, { onChange: invalidate })
  const stopChain = watchChainId(config, { onChange: invalidate })

  function snapshot() {
    const connection = getConnection(config)
    if (
      connection.status !== 'connected' ||
      !connection.address ||
      !connection.connector ||
      connection.chainId !== config.state.chainId
    )
      return undefined
    return {
      address: connection.address.toLowerCase(),
      chainId: connection.chainId,
      connectorUid: connection.connector.uid,
    }
  }

  function begin() {
    const context = snapshot()
    if (disposed || !context) return undefined
    const revision = ++generation
    // The returned check is bound to the selected account, actual connected
    // chain, connector and this particular simulation attempt.
    return {
      ...context,
      isCurrent() {
        const current = snapshot()
        return (
          !disposed &&
          generation === revision &&
          current?.address === context.address &&
          current.chainId === context.chainId &&
          current.connectorUid === context.connectorUid
        )
      },
    }
  }

  return {
    begin,
    invalidate,
    dispose() {
      if (disposed) return
      disposed = true
      invalidate()
      stopConnection()
      stopChain()
    },
  }
}
