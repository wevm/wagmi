# Review-only simulation controller

Use the Core connection and chain watchers to invalidate pending and completed
review state. The controller never asks a wallet to sign or send anything.

```ts
import { type Config, getConnection, watchConnection, watchChainId, simulateContract } from '@wagmi/core'
import { type Address, parseAbi } from 'viem'

const abi = parseAbi(['function approve(address spender, uint256 amount) returns (bool)'])

export function createReviewController(config: Config) {
  let revision = 0
  let disposed = false
  let review: Awaited<ReturnType<typeof simulateContract>> | undefined
  const invalidate = () => {
    revision++
    review = undefined
  }
  const stopConnection = watchConnection(config, { onChange: invalidate })
  const stopChain = watchChainId(config, { onChange: invalidate })

  async function propose(token: Address, spender: Address, amount: bigint) {
    invalidate()
    const version = revision
    const connection = getConnection(config)
    if (disposed || connection.status !== 'connected') throw new Error('connect a wallet first')
    const { address, chainId, connector } = connection
    const result = await simulateContract(config, {
      address: token,
      abi,
      functionName: 'approve',
      args: [spender, amount],
      account: address,
      chainId,
    })
    const current = getConnection(config)
    if (disposed || version !== revision || current.status !== 'connected' ||
        current.address !== address || current.chainId !== chainId ||
        current.connector.uid !== connector.uid || result.chainId !== chainId)
      throw new Error('simulation superseded by a changed wallet context')

    // Retain the canonical request from the simulation, not an assistant's
    // separately generated explanation. Keep it in memory; do not export
    // connector/account objects or treat the result as authorization.
    review = result
    return {
      revision: version,
      chainId,
      sender: address,
      token,
      spender,
      amount: amount.toString(),
      result: result.result,
    }
  }

  return {
    propose,
    // Recheck the revision immediately before displaying a separate, human
    // driven wallet confirmation. This is not an approval or write method.
    isCurrent(version: number) { return !disposed && version === revision && review !== undefined },
    invalidate,
    dispose() {
      disposed = true
      invalidate()
      stopConnection()
      stopChain()
    },
  }
}
```

A review can become stale even without wallet context changes (for example, a
new block). Simulation does not guarantee future execution. An actual wallet
flow must retain the same reviewed request and obtain independent human approval.

## Fixture cases

Use a mock Config/connector and a controllable simulateContract response:

1. Simulate on one account/chain and resolve; the current revision is valid.
2. Switch the account or chain before the promise resolves; the result is
   rejected and cannot become current, including switching away and back.
3. Switch or disconnect after a completed simulation; its revision is invalid.
4. Reject the simulation or dispose the controller; no review is current.
5. Start two proposals; resolving the older one cannot replace the newer one.

The controller has no writeContract, sign or broadcast method.
