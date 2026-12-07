import { config } from '@wagmi/test'
import { expect, test } from 'vitest'

import { connect } from '../actions/connect.js'
import { disconnect } from '../actions/disconnect.js'
import { createConnectionReviewGuard } from './connectionReviewGuard.js'

test('superseded and disconnected reviews cannot be reused', async () => {
  const connector = config.connectors[0]!
  await connect(config, { connector })
  const guard = createConnectionReviewGuard(config)
  try {
    const first = guard.begin()!
    expect(first.isCurrent()).toBe(true)
    const second = guard.begin()!
    expect(first.isCurrent()).toBe(false)
    expect(second.isCurrent()).toBe(true)
    guard.invalidate()
    expect(second.isCurrent()).toBe(false)
    const third = guard.begin()!
    await disconnect(config)
    expect(third.isCurrent()).toBe(false)
    expect(guard.begin()).toBeUndefined()
  } finally {
    guard.dispose()
    if (config.state.status === 'connected') await disconnect(config)
  }
})

test('disposing prevents later use', async () => {
  await connect(config, { connector: config.connectors[0]! })
  const guard = createConnectionReviewGuard(config)
  try {
    const review = guard.begin()!
    expect(review.isCurrent()).toBe(true)
    guard.dispose()
    guard.dispose()
    expect(review.isCurrent()).toBe(false)
    expect(guard.begin()).toBeUndefined()
  } finally {
    guard.dispose()
    await disconnect(config)
  }
})
