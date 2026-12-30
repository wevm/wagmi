import { createConfig, http } from '@wagmi/core'
import { tempo } from '@wagmi/core/chains'
import { tempoId } from '@wagmi/core/tempo'

export const config = createConfig({
  connectors: [
    tempoId({
      accessKey: { expiry: '1d', limits: [{ limit: '100', token: 'ousd' }] },
    }),
  ],
  chains: [tempo],
  multiInjectedProviderDiscovery: false,
  transports: {
    [tempo.id]: http(),
  },
})
