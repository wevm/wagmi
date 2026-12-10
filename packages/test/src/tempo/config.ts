import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  ChainNotConfiguredError,
  type Config,
  connect,
  createConnector,
  getConnection,
  getConnectorClient,
} from '@wagmi/core'
import * as chains from '@wagmi/core/chains'
import type { FixedArray } from '@wagmi/core/internal'
import { Mnemonic } from 'ox'
import * as React from 'react'
import {
  type Account,
  type Address,
  type Chain,
  type Client,
  createClient,
  defineChain,
  type Hex,
  http,
  numberToHex,
  parseUnits,
  SwitchChainError,
  type Transport,
} from 'viem'
import { sendTransactionSync } from 'viem/actions'
import { Actions, Addresses, Tick, Account as tempo_Account } from 'viem/tempo'
import { vi } from 'vitest'
import {
  type RenderHookOptions,
  type RenderHookResult,
  renderHook as vbr_renderHook,
} from 'vitest-browser-react'
import { createConfig, WagmiProvider } from 'wagmi'

export const port = Number(import.meta.env.RPC_PORT ?? 4000)

export const rpcUrl = (() => {
  const id =
    (typeof process !== 'undefined' &&
      Number(process.env.VITEST_POOL_ID ?? 1) +
        Math.floor(Math.random() * 10_000)) ||
    1 + Math.floor(Math.random() * 10_000)
  return `http://localhost:${port}/${id}`
})()

export const addresses = {
  alphaUsd: '0x20c0000000000000000000000000000000000001',
} as const

export const privateKeys = Array.from({ length: 20 }, (_, i) =>
  Mnemonic.toPrivateKey(
    'test test test test test test test test test test test junk',
    { as: 'Hex', path: Mnemonic.path({ account: i }) },
  ),
) as unknown as FixedArray<Hex, 20>

export const accounts = privateKeys.map((privateKey) =>
  tempo_Account.fromSecp256k1(privateKey),
) as unknown as FixedArray<tempo_Account.RootAccount, 20>

export const tempoLocal = defineChain({
  ...chains.tempoLocalnet,
  rpcUrls: { default: { http: [rpcUrl] } },
}).extend({ feeToken: 1n })

export const config = createConfig({
  chains: [tempoLocal],
  connectors: [
    localAccount({ privateKey: privateKeys[0] }),
    localAccount({ privateKey: privateKeys[1] }),
  ],
  pollingInterval: 25,
  storage: null,
  transports: {
    [tempoLocal.id]: http(),
  },
})

/**
 * Connector that signs with a local Tempo secp256k1 account, so tests need no
 * wallet.
 */
export function localAccount(parameters: { privateKey: Hex }) {
  const account = tempo_Account.fromSecp256k1(parameters.privateKey)

  return createConnector((config) => {
    let connected = false
    let currentChainId: number = config.chains[0].id

    return {
      id: 'localAccount',
      name: 'Local Account',
      type: 'localAccount' as const,
      async connect({ chainId, withCapabilities } = {}) {
        connected = true
        if (chainId) currentChainId = chainId
        return {
          accounts: (withCapabilities
            ? [{ address: account.address, capabilities: {} }]
            : [account.address]) as never,
          chainId: currentChainId,
        }
      },
      async disconnect() {
        connected = false
      },
      async getAccounts() {
        return connected ? [account.address] : []
      },
      async getChainId() {
        return currentChainId
      },
      async getClient({ chainId } = {}) {
        const chain = config.chains.find(
          (chain) => chain.id === (chainId ?? currentChainId),
        )
        const transport = chain && config.transports?.[chain.id]
        if (!chain || !transport) throw new ChainNotConfiguredError()
        return createClient({ account, chain, transport }) as never
      },
      async getProvider() {
        return {
          on() {},
          removeListener() {},
          async request({ method }: { method: string }) {
            if (method === 'eth_chainId') return numberToHex(currentChainId)
            if (method === 'eth_accounts' || method === 'eth_requestAccounts')
              return connected ? [account.address] : []
            return null
          },
        }
      },
      async isAuthorized() {
        return connected
      },
      async switchChain({ chainId }) {
        const chain = config.chains.find((chain) => chain.id === chainId)
        if (!chain) throw new SwitchChainError(new ChainNotConfiguredError())
        currentChainId = chainId
        config.emitter.emit('change', { chainId })
        return chain
      },
      onAccountsChanged(accounts) {
        config.emitter.emit('change', {
          accounts: accounts as readonly Address[],
        })
      },
      onChainChanged(chain) {
        config.emitter.emit('change', { chainId: Number(chain) })
      },
      async onDisconnect() {
        connected = false
        config.emitter.emit('disconnect')
      },
    }
  })
}

export const queryClient = new QueryClient()

export function createWrapper<component extends React.FunctionComponent<any>>(
  Wrapper: component,
  props: Parameters<component>[0],
  client = queryClient,
) {
  type Props = { children?: React.ReactNode | undefined }
  return function CreatedWrapper({ children }: Props) {
    return React.createElement(
      Wrapper,
      props,
      React.createElement(QueryClientProvider, { client }, children),
    )
  }
}

export function createRenderHook(config: Config, client: QueryClient) {
  return function renderHook<result, props>(
    renderCallback: (initialProps?: props) => result,
    options?: RenderHookOptions<props>,
  ): Promise<RenderHookResult<result, props>> {
    client.clear()
    return vbr_renderHook(renderCallback, {
      wrapper: createWrapper(
        WagmiProvider,
        { config, reconnectOnMount: false },
        client,
      ),
      ...options,
    })
  }
}

export const renderHook = createRenderHook(config, queryClient)

export async function restart() {
  await fetch(`${rpcUrl}/restart`)

  // Re-setup liquidity for fee tokens after restart
  if (getConnection(config).status === 'disconnected')
    await connect(config, {
      connector: config.connectors[0]!,
    })
  const client = config.getClient()

  // Temporarily restore real Date.now so viem calculates a valid validBefore timestamp.
  if ((Date.now as any).mockRestore) (Date.now as any).mockRestore()
  await Promise.all(
    [1n, 2n, 3n].map((id) =>
      Actions.amm.mintSync(client, {
        account: accounts[0],
        feeToken: Addresses.pathUsd,
        nonceKey: 'expiring',
        userTokenAddress: id,
        validatorTokenAddress: Addresses.pathUsd,
        validatorTokenAmount: parseUnits('1000', 6),
        to: accounts[0].address,
      }),
    ),
  )
  vi.spyOn(Date, 'now').mockReturnValue(
    new Date(Date.UTC(2023, 1, 1)).valueOf(),
  )
}

export async function destroy() {
  await fetch(`${rpcUrl}/destroy`)
}

export async function setupToken() {
  if (getConnection(config).status === 'disconnected')
    await connect(config, {
      connector: config.connectors[0]!,
    })
  const client = await getConnectorClient(config)
  return viem_setupToken(client as never)
}

export async function setupPoolWithLiquidity() {
  if (getConnection(config).status === 'disconnected')
    await connect(config, {
      connector: config.connectors[0]!,
    })
  const client = await getConnectorClient(config)
  return viem_setupPoolWithLiquidity(client as never)
}

export async function setupTokenPair() {
  if (getConnection(config).status === 'disconnected')
    await connect(config, {
      connector: config.connectors[0]!,
    })
  const client = await getConnectorClient(config)
  return viem_setupTokenPair(client as never)
}

export async function setupOrders() {
  if (getConnection(config).status === 'disconnected')
    await connect(config, {
      connector: config.connectors[0]!,
    })
  const client = await getConnectorClient(config)
  return viem_setupOrders(client as never)
}

export async function viem_setupToken(
  client: Client<Transport, typeof tempoLocal, Account>,
  parameters: Partial<
    Awaited<ReturnType<typeof Actions.token.createSync>>
  > = {},
) {
  const token = await Actions.token.createSync(client, {
    currency: 'USD',
    name: 'Test Token',
    symbol: 'TST',
    ...parameters,
  })

  await sendTransactionSync(client, {
    calls: [
      Actions.token.grantRoles.call(client, {
        role: 'issuer',
        to: client.account.address,
        token: token.token,
      }),
      Actions.token.mint.call(client, {
        amount: parseUnits('10000', 6),
        to: client.account.address,
        token: token.token,
      }),
    ],
  })

  return token
}

export async function viem_setupPoolWithLiquidity(
  client: Client<Transport, Chain, Account>,
) {
  // Create a new token for testing
  const { token } = await Actions.token.createSync(client, {
    name: 'Test Token',
    symbol: 'TEST',
    currency: 'USD',
  })

  // Grant issuer role to mint tokens
  await Actions.token.grantRolesSync(client, {
    token,
    roles: ['issuer'],
    to: client.account.address,
  })

  // Mint some tokens to account
  await Actions.token.mintSync(client, {
    to: client.account.address,
    amount: parseUnits('1000', 6),
    token,
  })

  // Add liquidity to pool
  await Actions.amm.mintSync(client, {
    userTokenAddress: token,
    validatorTokenAddress: addresses.alphaUsd,
    validatorTokenAmount: parseUnits('100', 6),
    to: client.account.address,
  })

  return { tokenAddress: token }
}

export async function viem_setupTokenPair(
  client: Client<Transport, typeof tempoLocal, Account>,
) {
  // Create quote token
  const { token: quoteToken } = await Actions.token.createSync(client, {
    name: 'Test Quote Token',
    symbol: 'QUOTE',
    currency: 'USD',
  })

  // Create base token
  const { token: baseToken } = await Actions.token.createSync(client, {
    name: 'Test Base Token',
    symbol: 'BASE',
    currency: 'USD',
    quoteToken,
  })

  await sendTransactionSync(client, {
    calls: [
      Actions.token.grantRoles.call(client, {
        token: baseToken,
        role: 'issuer',
        to: client.account.address,
      }),
      Actions.token.grantRoles.call(client, {
        token: quoteToken,
        role: 'issuer',
        to: client.account.address,
      }),
      Actions.token.mint.call(client, {
        token: baseToken,
        to: client.account.address,
        amount: parseUnits('10000', 6),
      }),
      Actions.token.mint.call(client, {
        token: quoteToken,
        to: client.account.address,
        amount: parseUnits('10000', 6),
      }),
      Actions.token.approve.call(client, {
        token: baseToken,
        spender: Addresses.stablecoinDex,
        amount: parseUnits('10000', 6),
      }),
      Actions.token.approve.call(client, {
        token: quoteToken,
        spender: Addresses.stablecoinDex,
        amount: parseUnits('10000', 6),
      }),
    ],
  })

  // Create the pair on the DEX
  return await Actions.dex.createPairSync(client, {
    base: baseToken,
  })
}

export async function viem_setupOrders(
  client: Client<Transport, typeof tempoLocal, Account>,
) {
  const { base: base1 } = await viem_setupTokenPair(client)
  const { base: base2 } = await viem_setupTokenPair(client)

  const bases = [base1, base2]

  // Create 50 orders with varying amounts, ticks, and tokens
  const calls = []
  for (let i = 0; i < 50; i++) {
    const token = bases[i % bases.length]!
    const amount = parseUnits(String(100 + i * 10), 6)
    const isBuy = i % 2 === 0
    const tickPrice = 1.0 + ((i % 20) - 10) * 0.001
    const tick = Tick.fromPrice(String(tickPrice))

    calls.push(
      Actions.dex.place.call({
        token,
        amount,
        type: isBuy ? 'buy' : 'sell',
        tick,
      }),
    )
  }

  await sendTransactionSync(client, { calls } as never)

  return { bases }
}
