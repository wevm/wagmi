import { accounts, config } from '@wagmi/test'
import { expect, test } from 'vitest'

import { mock } from '../connectors/mock.js'
import { connect } from './connect.js'
import { disconnect } from './disconnect.js'

const connector = config._internal.connectors.setup(mock({ accounts }))

test('default', async () => {
  await connect(config, { connector })
  expect(config.state.status).toEqual('connected')
  await disconnect(config)
  expect(config.state.status).toEqual('disconnected')
})

test('parameters: connector', async () => {
  await connect(config, { connector })
  expect(config.state.status).toEqual('connected')
  await disconnect(config, { connector })
  expect(config.state.status).toEqual('disconnected')
})

test('behavior: uses next connector on disconnect', async () => {
  const connector_ = config._internal.connectors.setup(mock({ accounts }))
  await connect(config, { connector: connector_ })
  await connect(config, { connector })

  expect(config.state.status).toEqual('connected')
  await disconnect(config, { connector })
  expect(config.state.status).toEqual('connected')
  await disconnect(config, { connector: connector_ })
})

test('behavior: keeps a connection made while disconnect is pending', async () => {
  const connector1 = config._internal.connectors.setup(mock({ accounts }))
  const connector2 = config._internal.connectors.setup(mock({ accounts }))
  await connect(config, { connector: connector1 })

  // Make `connector1.disconnect()` resolve only when we say so.
  const disconnect_ = connector1.disconnect
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  connector1.disconnect = async () => {
    await pending
    return disconnect_()
  }

  const promise = disconnect(config, { connector: connector1 })
  await connect(config, { connector: connector2 })
  release()
  await promise

  expect(config.state.status).toEqual('connected')
  expect(config.state.current).toBe(connector2.uid)
  expect([...config.state.connections.keys()]).toEqual([connector2.uid])

  await disconnect(config, { connector: connector2 })
  expect(config.state.status).toEqual('disconnected')
})
