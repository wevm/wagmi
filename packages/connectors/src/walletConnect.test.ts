import { EventEmitter } from 'node:events'
import { createConfig, getConnection } from '@wagmi/core'
import { mainnet, optimism } from '@wagmi/core/chains'
import { accounts, config, walletConnectProjectId } from '@wagmi/test'
import { HttpResponse, http as mswHttp } from 'msw'
import { setupServer } from 'msw/node'
import { getAddress, http } from 'viem'
import {
  afterAll,
  afterEach,
  beforeAll,
  expect,
  expectTypeOf,
  test,
  vi,
} from 'vitest'

import { walletConnect } from './walletConnect.js'

const handlers = [
  mswHttp.get('https://relay.walletconnect.com', async () =>
    HttpResponse.json(
      {
        topic: '222781e3-3fad-4184-acde-077796bf0d3d',
        type: 'sub',
        payload: '',
        silent: true,
      },
      { status: 200 },
    ),
  ),
]

const server = setupServer(...handlers)

beforeAll(() => {
  server.listen({
    onUnhandledRequest: 'warn',
  })

  const matchMedia = vi.fn().mockImplementation((query) => {
    return {
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(), // deprecated
      removeListener: vi.fn(), // deprecated
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }
  })
  vi.stubGlobal('matchMedia', matchMedia)
})

afterEach(() => server.resetHandlers())

afterAll(() => server.close())

test('setup', () => {
  const connectorFn = walletConnect({ projectId: walletConnectProjectId })
  const connector = config._internal.connectors.setup(connectorFn)
  expect(connector.name).toEqual('WalletConnect')

  type ConnectFnParameters = NonNullable<
    Parameters<(typeof connector)['connect']>[0]
  >
  expectTypeOf<ConnectFnParameters['pairingTopic']>().toMatchTypeOf<
    string | undefined
  >()
})

test('behavior: listens for provider events after a connection not started by `connect`', async () => {
  const provider = new (class extends EventEmitter {
    accounts: string[] = []
    chainId = mainnet.id
    events = this
    session: object | undefined = undefined
  })()

  vi.resetModules()
  vi.doMock('@walletconnect/ethereum-provider', () => ({
    EthereumProvider: { init: async () => provider },
  }))

  try {
    const { walletConnect } = await import('./walletConnect.js')
    const config = createConfig({
      chains: [mainnet, optimism],
      connectors: [walletConnect({ projectId: walletConnectProjectId })],
      multiInjectedProviderDiscovery: false,
      storage: null,
      transports: { [mainnet.id]: http(), [optimism.id]: http() },
    })
    await vi.waitFor(() => expect(provider.listenerCount('connect')).toBe(1))

    // Connection started outside of `connect` (e.g. `provider.authenticate`)
    provider.accounts = [accounts[0]]
    provider.session = {}
    provider.emit('connect', { chainId: '0x1' })
    await vi.waitFor(() =>
      expect(getConnection(config).status).toBe('connected'),
    )
    expect(provider.listenerCount('connect')).toBe(0)

    provider.emit('chainChanged', '0xa')
    expect(getConnection(config).chainId).toBe(optimism.id)

    provider.emit('accountsChanged', [accounts[1]])
    expect(getConnection(config).address).toBe(getAddress(accounts[1]))

    provider.emit('disconnect')
    await vi.waitFor(() =>
      expect(getConnection(config).status).toBe('disconnected'),
    )
  } finally {
    vi.doUnmock('@walletconnect/ethereum-provider')
  }
})
