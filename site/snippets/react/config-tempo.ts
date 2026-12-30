import { createConfig, http } from 'wagmi'
import { tempo } from 'wagmi/chains'
import { tempoId } from 'wagmi/tempo'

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
