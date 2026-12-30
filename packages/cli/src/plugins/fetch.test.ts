import { once } from 'node:events'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { bypass } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'

import {
  address,
  apiKey,
  getHandlers,
  timeoutAddress,
  unverifiedContractAddress,
} from '../../test/utils.js'
import { fetch, getCacheDir } from './fetch.js'

const baseUrl = 'https://api.etherscan.io/v2/api'
const server = setupServer(...getHandlers(baseUrl))

beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

type Fetch = Parameters<typeof fetch>[0]
const request: Fetch['request'] = ({ address }) => {
  return {
    url: `${baseUrl}?module=contract&action=getabi&address=${address}&apikey=${apiKey}`,
  }
}
const parse: Fetch['parse'] = async ({ response }) => {
  const data = (await response.json()) as
    | { status: '1'; message: 'OK'; result: string }
    | { status: '0'; message: 'NOTOK'; result: string }
  if (data.status === '0') throw new Error(data.result)
  return JSON.parse(data.result)
}

test('fetches ABI', async () => {
  await expect(
    fetch({
      contracts: [{ name: 'WagmiMintExample', address }],
      request,
      parse,
    }).contracts?.(),
  ).resolves.toMatchSnapshot()
})

test('fails to fetch for unverified contract', async () => {
  await expect(
    fetch({
      contracts: [
        { name: 'WagmiMintExample', address: unverifiedContractAddress },
      ],
      request,
      parse,
    }).contracts?.(),
  ).rejects.toThrowErrorMatchingInlineSnapshot(
    '[Error: Contract source code not verified]',
  )
})

test('aborts request', async () => {
  await expect(
    fetch({
      contracts: [{ name: 'WagmiMintExample', address: timeoutAddress }],
      request,
      parse,
      timeoutDuration: 1_000,
    }).contracts?.(),
  ).rejects.toThrowErrorMatchingInlineSnapshot(
    '[AbortError: This operation was aborted]',
  )
})

test('aborts while reading response body', async ({ onTestFinished }) => {
  const httpServer = createServer((_, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.flushHeaders()
    const timeout = setTimeout(() => response.end('[]'), 2_000)
    response.once('close', () => clearTimeout(timeout))
  })
  onTestFinished(() => {
    httpServer.close()
    httpServer.closeAllConnections()
  })
  httpServer.listen(0, '127.0.0.1')
  await once(httpServer, 'listening')

  const { port } = httpServer.address() as AddressInfo
  const cacheKey = `slow-response-body-${port}`
  onTestFinished(() => rm(`${getCacheDir()}/${cacheKey}.json`, { force: true }))
  const parse = vi.fn<NonNullable<Fetch['parse']>>(({ response }) =>
    response.json(),
  )

  await expect(
    fetch({
      contracts: [{ name: 'SlowResponseBody' }],
      getCacheKey: () => cacheKey,
      request: () => ({ url: bypass(`http://127.0.0.1:${port}`) }),
      parse,
      timeoutDuration: 1_000,
    }).contracts?.(),
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(parse).toHaveBeenCalledOnce()
})

test('reads from cache', async () => {
  const cacheDir = getCacheDir()
  await mkdir(cacheDir, { recursive: true })

  const contract = {
    name: 'WagmiMintExample',
    address: timeoutAddress,
  } as const
  const cacheKey = JSON.stringify(contract)
  const cacheFilePath = `${cacheDir}/${cacheKey}.json`
  await writeFile(
    cacheFilePath,
    JSON.stringify(
      {
        abi: [
          {
            inputs: [],
            name: 'mint',
            outputs: [],
            stateMutability: 'nonpayable',
            type: 'function',
          },
        ],
        timestamp: Date.now() + 30_000,
      },
      null,
      2,
    ),
  )

  await expect(
    fetch({
      contracts: [contract],
      request,
      parse,
    }).contracts?.(),
  ).resolves.toMatchInlineSnapshot(`
      [
        {
          "abi": [
            {
              "inputs": [],
              "name": "mint",
              "outputs": [],
              "stateMutability": "nonpayable",
              "type": "function",
            },
          ],
          "address": "0xecb504d39723b0be0e3a9aa33d646642d1051ee1",
          "name": "WagmiMintExample",
        },
      ]
    `)

  await rm(cacheDir, { recursive: true })
})

test('fails and reads from cache', async () => {
  const cacheDir = getCacheDir()
  await mkdir(cacheDir, { recursive: true })

  const contract = {
    name: 'WagmiMintExample',
    address: timeoutAddress,
  } as const
  const cacheKey = JSON.stringify(contract)
  const cacheFilePath = `${cacheDir}/${cacheKey}.json`
  await writeFile(
    cacheFilePath,
    JSON.stringify(
      {
        abi: [
          {
            inputs: [],
            name: 'mint',
            outputs: [],
            stateMutability: 'nonpayable',
            type: 'function',
          },
        ],
        timestamp: Date.now() - 30_000,
      },
      null,
      2,
    ),
  )

  await expect(
    fetch({
      contracts: [contract],
      request,
      parse,
      timeoutDuration: 1,
    }).contracts?.(),
  ).resolves.toMatchInlineSnapshot(`
      [
        {
          "abi": [
            {
              "inputs": [],
              "name": "mint",
              "outputs": [],
              "stateMutability": "nonpayable",
              "type": "function",
            },
          ],
          "address": "0xecb504d39723b0be0e3a9aa33d646642d1051ee1",
          "name": "WagmiMintExample",
        },
      ]
    `)

  await rm(cacheDir, { recursive: true })
})
