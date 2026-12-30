import { Accounts, Store } from 'accounts'
import { viem } from 'accounts/plugins'
import * as test_ from 'accounts/test'
import { http } from 'viem'
import { tempo, tempoModerato } from 'viem/tempo/chains'
import { describe, expect, test, vi } from 'vitest'

import { connect } from '../actions/connect.js'
import { disconnect } from '../actions/disconnect.js'
import { getConnection } from '../actions/getConnection.js'
import { reconnect } from '../actions/reconnect.js'
import { createConfig } from '../createConfig.js'
import { createStorage } from '../createStorage.js'
import { tempoId } from './Connectors.js'

const chains = [tempo, tempoModerato] as const
const transports = { [tempo.id]: http(), [tempoModerato.id]: http() }

/** Returns a wagmi storage over a map, as the tabs of one page share `localStorage`. */
function storage() {
  const values = new Map<string, string>()
  return createStorage({
    storage: {
      getItem: (key) => values.get(key) ?? null,
      removeItem: (key) => void values.delete(key),
      setItem: (key, value) => void values.set(key, value),
    },
  })
}

describe('tempoId', () => {
  test('connects, reconnects a saved session, and disconnects', async () => {
    const store = Store.memory()
    const options = {
      clientId: 'https://app.example.com',
      plugins: [test_.dialog()],
      store,
      url: 'http://127.0.0.1:9',
    }
    const config = createConfig({
      chains,
      connectors: [tempoId(options)],
      storage: storage(),
      transports,
    })

    const connected = await connect(config, {
      connector: config.connectors[0]!,
    })
    // A second config on the same store, as a page's next load.
    const next = createConfig({
      chains,
      connectors: [tempoId(options)],
      storage: storage(),
      transports,
    })
    await reconnect(next)
    const reconnected = getConnection(next)
    await disconnect(next)

    expect({
      chainId: connected.chainId,
      connector: config.connectors[0]!.id,
      disconnected: getConnection(next).status,
      reconnected: reconnected.status,
      same: reconnected.address === connected.accounts[0],
    }).toMatchInlineSnapshot(`
      {
        "chainId": 4217,
        "connector": "tempoId",
        "disconnected": "disconnected",
        "reconnected": "connected",
        "same": true,
      }
    `)
  })

  test('connects an existing instance, and follows its own sign-in and sign-out', async () => {
    const accounts = Accounts.create({
      clientId: 'https://app.example.com',
      plugins: [test_.dialog(), viem()],
      store: Store.memory(),
      url: 'http://127.0.0.1:9',
    })
    const config = createConfig({
      chains,
      connectors: [tempoId({ instance: accounts })],
      storage: storage(),
      transports,
    })
    await reconnect(config)
    const before = getConnection(config).status

    await accounts.dialog.signIn()
    await vi.waitFor(() =>
      expect(getConnection(config).status).toBe('connected'),
    )
    const instance = await config.connectors[0]!.getInstance()
    await accounts.signOut()
    await vi.waitFor(() =>
      expect(getConnection(config).status).toBe('disconnected'),
    )

    expect({ before, same: instance === accounts }).toMatchInlineSnapshot(`
      {
        "before": "disconnected",
        "same": true,
      }
    `)
  })
})
