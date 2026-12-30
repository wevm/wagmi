import { accounts, config, mainnet } from '@wagmi/test'
import { http } from 'viem'
import { afterEach, expect, test, vi } from 'vitest'

import {
  type CreateConnectorFn,
  createConnector,
} from '../connectors/createConnector.js'
import { type MockParameters, mock } from '../connectors/mock.js'
import { type Connector, createConfig } from '../createConfig.js'
import { createStorage } from '../createStorage.js'
import { connect } from './connect.js'
import { disconnect } from './disconnect.js'
import { reconnect } from './reconnect.js'
import { switchConnection } from './switchConnection.js'

const connector = config._internal.connectors.setup(
  mock({
    accounts,
    features: { reconnect: true },
  }),
)

function createIsolatedConfig() {
  return createConfig({
    chains: [mainnet],
    connectors: [
      mock({ accounts, features: { defaultConnected: true, reconnect: true } }),
    ],
    storage: null,
    transports: { [mainnet.id]: http() },
  })
}

afterEach(async () => {
  if (config.state.current === connector.uid)
    await disconnect(config, { connector })
  else if (config.state.current) await disconnect(config)
})

test('default', async () => {
  await expect(
    reconnect(config, { connectors: [connector] }),
  ).resolves.toStrictEqual([])
  expect(config.state.status).toEqual('disconnected')
})

test('parameters: connectors (Connector)', async () => {
  await connect(config, { connector })
  await expect(
    reconnect(config, { connectors: [connector] }),
  ).resolves.toMatchObject(
    expect.arrayContaining([
      expect.objectContaining({
        accounts: expect.any(Array),
        chainId: expect.any(Number),
      }),
    ]),
  )
  expect(config.state.status).toEqual('connected')
})

test('parameters: connectors (CreateConnectorFn)', async () => {
  const connector = mock({
    accounts,
    features: { reconnect: true },
  })
  await connect(config, { connector })
  await expect(
    reconnect(config, { connectors: [connector] }),
  ).resolves.toMatchObject(
    expect.arrayContaining([
      expect.objectContaining({
        accounts: expect.any(Array),
        chainId: expect.any(Number),
      }),
    ]),
  )
  expect(config.state.status).toEqual('connected')
})

test("behavior: doesn't reconnect if already reconnecting", async () => {
  const config = createIsolatedConfig()
  const results = await Promise.all([reconnect(config), reconnect(config)])
  expect(results.map((x) => x.length)).toEqual([1, 0])
  expect(config.state.status).toEqual('connected')
})

test('behavior: reconnects when status is reconnecting', async () => {
  const config = createIsolatedConfig()
  config.setState((x) => ({ ...x, status: 'reconnecting' }))
  await expect(reconnect(config)).resolves.toHaveLength(1)
  expect(config.state.status).toEqual('connected')
})

test('behavior: reconnects independent configs sequentially', async () => {
  const configs = [createIsolatedConfig(), createIsolatedConfig()]
  for (const config of configs) await reconnect(config)
  expect(configs.map((x) => x.state.status)).toEqual(['connected', 'connected'])
})

test('behavior: reconnects independent configs concurrently', async () => {
  const configs = [createIsolatedConfig(), createIsolatedConfig()]
  const results = await Promise.all(configs.map((x) => reconnect(x)))
  expect(results.map((x) => x.length)).toEqual([1, 1])
  expect(configs.map((x) => x.state.status)).toEqual(['connected', 'connected'])
})

test('behavior: reconnects after connector throws', async () => {
  const broken = createConnector(() => {
    throw new Error('setup failed')
  })
  await expect(
    reconnect(createIsolatedConfig(), { connectors: [broken] }),
  ).rejects.toThrowError('setup failed')
  await expect(reconnect(createIsolatedConfig())).resolves.toHaveLength(1)
})

test('behavior: recovers from invalid state', async () => {
  const state = {
    'wagmi.store': JSON.stringify({
      state: {
        status: 'connected', // <-- invalid - `status` should not be kept in storage
        chainId: 1,
        current: '983b8aca245',
      },
      version: Number.NaN, // mocked version is `'x.y.z'`, which will get interpreted as `NaN`
    }),
  } as Record<string, string>
  Object.defineProperty(window, 'localStorage', {
    value: {
      getItem: vi.fn((key) => state[key] ?? null),
      removeItem: vi.fn((key) => state.delete?.[key]),
      setItem: vi.fn((key, value) => {
        state[key] = value
      }),
    },
    writable: true,
  })

  const storage = createStorage<{ store: object }>({
    storage: window.localStorage,
  })

  const config = createConfig({
    chains: [mainnet],
    storage,
    transports: {
      [mainnet.id]: http(),
    },
  })

  await reconnect(config, { connectors: [connector] })

  expect(config.state).toMatchInlineSnapshot(`
    {
      "chainId": 1,
      "connections": Map {},
      "current": null,
      "status": "disconnected",
    }
  `)
})

test('behavior: does not strand status if `isAuthorized` rejects', async () => {
  const connector = config._internal.connectors.setup(
    mock({ accounts, features: { reconnect: true } }),
  )
  vi.spyOn(connector, 'isAuthorized').mockRejectedValueOnce(
    new Error('stale session'),
  )

  await expect(
    reconnect(config, { connectors: [connector] }),
  ).resolves.toStrictEqual([])
  expect(config.state.status).toEqual('disconnected')

  // a later `reconnect` is not blocked by a stuck in-progress flag
  await connect(config, { connector })
  await expect(
    reconnect(config, { connectors: [connector] }),
  ).resolves.toHaveLength(1)
})

test('behavior: removes connections restored from storage when another connector connected', async () => {
  const gate = createGate()
  const { config, restored } = await reload([
    wallet('walletA', { gate }),
    wallet('walletB'),
  ])
  const [walletA, walletB] = config.connectors as [Connector, Connector]
  expect([...config.state.connections.keys()]).toEqual([restored])
  expect(
    config.state.connections.get(restored)!.connector.emitter,
  ).toBeUndefined()

  // wallet B connects while `reconnect` waits for wallet A's provider
  const promise = reconnect(config, { connectors: [walletA] })
  await gate.entered
  await connect(config, { connector: walletB })
  gate.open()
  await expect(promise).resolves.toStrictEqual([])

  expect(config.state.status).toEqual('connected')
  expect(config.state.current).toEqual(walletB.uid)
  expect([...config.state.connections.keys()]).toEqual([walletB.uid])

  await disconnect(config)
  expect(config.state).toMatchInlineSnapshot(`
    {
      "chainId": 1,
      "connections": Map {},
      "current": null,
      "status": "disconnected",
    }
  `)
  await expect(disconnect(config)).resolves.toBeUndefined()
})

test('behavior: removes connections restored from storage when a connect was rejected', async () => {
  const gate = createGate()
  const { config, restored } = await reload([
    wallet('walletA', { gate }),
    wallet('walletB', { features: { connectError: true } }),
  ])
  const [walletA, walletB] = config.connectors as [Connector, Connector]
  expect([...config.state.connections.keys()]).toEqual([restored])

  // wallet B rejects the request while `reconnect` waits for wallet A's
  // provider. `connect` then sets `status` to `'connected'` for the restored
  // connection.
  const promise = reconnect(config, { connectors: [walletA] })
  await gate.entered
  await expect(connect(config, { connector: walletB })).rejects.toThrow(
    'User rejected the request.',
  )
  expect(config.state.status).toEqual('connected')
  expect(config.state.current).toEqual(restored)
  gate.open()
  await expect(promise).resolves.toStrictEqual([])

  expect(config.state).toMatchInlineSnapshot(`
    {
      "chainId": 1,
      "connections": Map {},
      "current": null,
      "status": "disconnected",
    }
  `)
})

test.each([{ current: 'live' }, { current: 'restored' }] as const)(
  'behavior: keeps live connections when removing connections restored from storage (current: $current)',
  async ({ current }) => {
    const gate = createGate()
    const { config, restored } = await reload([
      wallet('walletA', { gate }),
      wallet('walletB'),
    ])
    const [walletA, walletB] = config.connectors as [Connector, Connector]
    expect([...config.state.connections.keys()]).toEqual([restored])

    // wallets B and C connect while `reconnect` waits for wallet A's provider.
    // Wallet C is not in `config.connectors` and has no `isAuthorized` once set
    // up, because only enumerable properties are copied.
    const promise = reconnect(config, { connectors: [walletA] })
    await gate.entered
    await connect(config, { connector: walletB })
    await connect(config, {
      connector: createConnector((config) => {
        const connector = wallet('walletC')(config)
        Object.defineProperty(connector, 'isAuthorized', { enumerable: false })
        return connector
      }),
    })
    const walletC = config.state.connections.get(
      config.state.current!,
    )!.connector
    expect(walletC.isAuthorized).toBeUndefined()
    if (current === 'restored')
      await switchConnection(config, {
        connector: config.state.connections.get(restored)!.connector,
      })
    expect(config.state.current).toEqual(
      current === 'live' ? walletC.uid : restored,
    )
    gate.open()
    await expect(promise).resolves.toStrictEqual([])

    expect(config.state.status).toEqual('connected')
    expect([...config.state.connections.keys()]).toEqual([
      walletB.uid,
      walletC.uid,
    ])
    expect(config.state.current).toEqual(
      current === 'live' ? walletC.uid : walletB.uid,
    )
  },
)

type Gate = {
  /** Resolves once a connector waits at the gate. */
  entered: Promise<void>
  open(): void
  wait(): Promise<void>
}

function createGate(): Gate {
  let enter!: () => void
  let open!: () => void
  const entered = new Promise<void>((resolve) => {
    enter = resolve
  })
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return {
    entered,
    open,
    wait() {
      enter()
      return opened
    },
  }
}

/** `mock` with its own `id`. With `gate`, its provider loads once the gate opens. */
function wallet(
  id: string,
  parameters: { features?: MockParameters['features']; gate?: Gate } = {},
) {
  const { features, gate } = parameters
  return createConnector((config) => {
    const connector = mock({ accounts, features })(config)
    return {
      ...connector,
      id,
      async getProvider(parameters) {
        await gate?.wait()
        return connector.getProvider(parameters)
      },
    }
  })
}

/**
 * Connects wallet A, then creates the next config on the same storage (a
 * reload). That config restores wallet A's connection from storage, with a
 * partial connector.
 */
async function reload(connectors: CreateConnectorFn[]) {
  const items = new Map<string, string>()
  const parameters = {
    chains: [mainnet],
    multiInjectedProviderDiscovery: false,
    storage: createStorage({
      storage: {
        getItem: (key) => items.get(key),
        removeItem: (key) => void items.delete(key),
        setItem: (key, value) => void items.set(key, value),
      },
    }),
    transports: { [mainnet.id]: http() },
  } as const

  const previous = createConfig({
    ...parameters,
    connectors: [wallet('walletA')],
  })
  await connect(previous, { connector: previous.connectors[0]! })

  const config = createConfig({ ...parameters, connectors })
  await new Promise<void>((resolve) => {
    config._internal.store.persist.onFinishHydration(() => resolve())
  })
  return { config, restored: previous.connectors[0]!.uid }
}
