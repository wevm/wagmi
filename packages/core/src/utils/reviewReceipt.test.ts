import { config } from '@wagmi/test'
import type { Hash } from 'viem'
import { expect, test } from 'vitest'

import { connect } from '../actions/connect.js'
import { disconnect } from '../actions/disconnect.js'
import { createReviewReceipt } from './reviewReceipt.js'

const digest = ('0x' + '11'.repeat(32)) as Hash
const changed = ('0x' + '22'.repeat(32)) as Hash

test('a matching receipt is single use, while mismatches also consume it', async () => {
  await connect(config, { connector: config.connectors[0]! })
  try {
    const first = createReviewReceipt(config, { digest, validForMs: 100 })
    expect(first.consume(digest)).toBe(true)
    expect(first.consume(digest)).toBe(false)
    const second = createReviewReceipt(config, { digest, validForMs: 100 })
    expect(second.consume(changed)).toBe(false)
    expect(second.consume(digest)).toBe(false)
  } finally {
    await disconnect(config)
  }
})

test('expiry, clock rollback and disconnect invalidate receipts', async () => {
  await connect(config, { connector: config.connectors[0]! })
  let clock = 10
  try {
    const first = createReviewReceipt(config, { digest, validForMs: 100, now: () => clock })
    clock = 110
    expect(first.consume(digest)).toBe(false)
    const second = createReviewReceipt(config, { digest, validForMs: 100, now: () => clock })
    clock = 109
    expect(second.consume(digest)).toBe(false)
    const third = createReviewReceipt(config, { digest, validForMs: 100, now: () => clock })
    await disconnect(config)
    expect(third.consume(digest)).toBe(false)
  } finally {
    if (config.state.status === 'connected') await disconnect(config)
  }
})
