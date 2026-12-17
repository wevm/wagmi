# `zone.getZoneInfo`

Gets metadata for a Tempo zone chain, including the latest imported Tempo block number, zone ID, parent chain ID, sequencer, and available zone tokens.

This action expects the zone transport to already have an authorization token in storage. Use [`zone.signAuthorizationToken`](/tempo/actions/zone.signAuthorizationToken) first.

::: info Requires viem >=2.56.2
Zone actions and hooks require `viem >=2.56.2`.
:::

## Usage

::: code-group

```ts [example.ts]
import { createConfig } from 'wagmi'
import { tempoId } from 'wagmi/tempo'
import { http as zoneHttp, Zone } from 'viem/tempo'

const zoneChain = Zone.b

const config = createConfig({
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

import { Actions } from 'wagmi/tempo'

await Actions.zone.signAuthorizationToken(config, {
  chainId: zoneChain.id,
})

const result = await Actions.zone.getZoneInfo(config, {
  chainId: zoneChain.id,
})

console.log('Zone ID:', result.zoneId)
// @log: Zone ID: 7
```

:::

## Return Type

```ts
type ReturnType = {
  chainId: number
  sequencer: Address
  tempoBlockNumber: bigint
  zoneId: number
  zoneTokens: readonly Address[]
}
```

Zone metadata for the configured zone chain.

## Parameters

### chainId (optional)

- **Type:** `number`

Zone chain ID to query. Useful when your Wagmi config supports more than one chain.

## Viem

- [`zone.getZoneInfo`](https://viem.sh/tempo/actions/zone.getZoneInfo)
