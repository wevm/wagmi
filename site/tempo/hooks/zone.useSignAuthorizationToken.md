# `zone.useSignAuthorizationToken`

Hook for signing and storing a Tempo zone authorization token.

Use this hook before querying zone RPC methods that require the zone transport to send an `X-Authorization-Token` header.

::: info Requires viem >=2.56.2
Zone actions and hooks require `viem >=2.56.2`.
:::

## Usage

::: code-group
```ts [example.ts]
import { Hooks } from 'wagmi/tempo'
import { Zone } from 'viem/tempo'

const zoneChain = Zone.b
const signAuthorizationToken = Hooks.zone.useSignAuthorizationToken()

const result = await signAuthorizationToken.mutateAsync({
  chainId: zoneChain.id,
})

console.log('Token:', result.token)
// @log: Token: 0x1234
```

```ts [wagmi.config.ts] filename="wagmi.config.ts"
// @noErrors
import { createConfig } from 'wagmi'
import { tempoId } from 'wagmi/tempo'
import { http as zoneHttp, Zone } from 'viem/tempo'

const zoneChain = Zone.b

export const config = createConfig({
  connectors: [
    tempoId({
      accessKey: { expiry: '1d', limits: [{ limit: '100', token: 'ousd' }] },
    }),
  ],
  chains: [zoneChain],
  multiInjectedProviderDiscovery: false,
  transports: {
    [zoneChain.id]: zoneHttp(),
  },
})
```
:::

## Return Type

See [TanStack Query mutation docs](https://tanstack.com/query/v5/docs/framework/react/reference/useMutation) for more info hook return types.

### data

See [Wagmi Action `zone.signAuthorizationToken` Return Type](/tempo/actions/zone.signAuthorizationToken#return-type)

### mutate/mutateAsync

See [Wagmi Action `zone.signAuthorizationToken` Parameters](/tempo/actions/zone.signAuthorizationToken#parameters)

## Parameters

### config

`Config | undefined`

[`Config`](https://wagmi.sh/react/api/createConfig#config) to use instead of retrieving from the nearest [`WagmiProvider`](https://wagmi.sh/react/api/WagmiProvider).

### mutation

See the [TanStack Query mutation docs](https://tanstack.com/query/v5/docs/framework/react/reference/useMutation) for more info hook parameters.

## Action

- [`zone.signAuthorizationToken`](/tempo/actions/zone.signAuthorizationToken)
