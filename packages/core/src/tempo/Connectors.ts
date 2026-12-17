import type { Plugin } from 'accounts'
import type { TempoId } from 'accounts/tempo-id'
import type { Address } from 'viem'

import {
  type CreateConnectorFn,
  createConnector,
} from '../connectors/createConnector.js'

/**
 * Connector for [Tempo ID](https://accounts.tempo.xyz): a wallet whose session is the connection.
 * A sign-in connects, and a sign-out disconnects.
 *
 * The connector adapts the controller of `TempoId.create`, from `accounts/tempo-id`, to wagmi.
 * `accounts` is an optional peer dependency, so an app that uses the connector installs it. The
 * connector imports `accounts` at its first use: `setup` in a browser, or any other call. The
 * errors that the connector throws, such as `SignInRequiredError`, are exports of
 * `accounts/tempo-id`.
 *
 * With `instance`, the connector connects an instance that the app created with `Accounts.create`
 * and the `viem` plugin, such as one that the rest of the app shares.
 *
 * @example
 * ```ts
 * import { connect, createConfig, http } from '@wagmi/core'
 * import { tempo } from '@wagmi/core/chains'
 * import { tempoId } from '@wagmi/core/tempo'
 *
 * const config = createConfig({
 *   chains: [tempo],
 *   connectors: [
 *     tempoId({ accessKey: { expiry: '1d', limits: [{ limit: '10', token: 'ousd' }] } }),
 *   ],
 *   transports: { [tempo.id]: http() },
 * })
 *
 * await connect(config, { connector: config.connectors[0]! })
 * ```
 *
 * @param parameters - The options of `TempoId.create` but `chains`, `transports`, and
 *   `shouldConnect`, which the connector takes from the config, or an existing `instance`. See the
 *   [`accounts` docs](https://accounts.tempo.xyz/docs/guides/wagmi).
 * @returns The connector.
 */
export function tempoId<const plugins extends readonly Plugin.Option[] = []>(
  parameters: tempoId.Parameters<plugins> = {},
): CreateConnectorFn<tempoId.Provider, tempoId.Properties<plugins>> {
  return createConnector<tempoId.Provider, tempoId.Properties<plugins>>(
    (config) => {
      let controller: Promise<TempoId.TempoId<plugins>> | undefined
      // wagmi's `reconnect` calls `isAuthorized`, then `connect` with `isReconnecting`. The
      // controller's `restore` does both, so `connect` takes the result of `isAuthorized`.
      let restoring: ReturnType<TempoId.TempoId['restore']> | undefined

      /** Returns whether wagmi's storage names no current connection, or this connector's. */
      async function shouldConnect() {
        // Without storage, the connector cannot read wagmi's current connection, so it connects
        // nothing, never over another wallet.
        if (!config.storage) return false
        const store = (await config.storage.getItem('store')) as
          | {
              state?: {
                connections?: Map<string, { connector?: { id?: string } }>
                current?: string | null
              }
            }
          | null
          | undefined
        const current = store?.state?.current
        const holder = current
          ? store?.state?.connections?.get?.(current)?.connector?.id
          : undefined
        return !holder || holder === 'tempoId'
      }

      /** Returns the controller, which the first call imports and creates. */
      function load() {
        controller ??= import('accounts/tempo-id').then((module) => {
          const options = {
            chains: config.chains,
            shouldConnect,
            transports: config.transports,
          }
          const created = (
            parameters.instance
              ? module.TempoId.create({
                  ...options,
                  instance: parameters.instance,
                })
              : module.TempoId.create<plugins>({ ...parameters, ...options })
          ) as TempoId.TempoId<plugins>
          created.subscribe((event) => {
            if (event.type === 'accountsChanged')
              return config.emitter.emit('change', { accounts: event.accounts })
            if (event.type === 'chainChanged')
              return config.emitter.emit('change', { chainId: event.chainId })
            if (event.type === 'connect')
              return config.emitter.emit('connect', {
                accounts: event.accounts,
                chainId: event.chainId,
              })
            config.emitter.emit('disconnect')
          })
          return created
        })
        return controller
      }

      return {
        async connect(parameters = {}) {
          const { isReconnecting, withCapabilities, ...rest } = parameters
          const pending = restoring
          restoring = undefined
          const tempoId = await load()
          const result = await (async () => {
            if (!isReconnecting) return tempoId.connect(rest)
            const restored = await (pending ?? tempoId.restore())
            if (restored) return restored
            const { SignInIncompleteError } = await import('accounts/tempo-id')
            throw new SignInIncompleteError()
          })()
          return {
            accounts: withCapabilities
              ? result.accounts.map((address) => ({
                  address,
                  capabilities: {},
                }))
              : result.accounts,
            chainId: result.chainId,
          } as never
        },
        async disconnect() {
          return (await load()).disconnect()
        },
        async getAccounts() {
          return (await load()).getAccounts()
        },
        async getChainId() {
          return (await load()).getChainId()
        },
        async getClient(parameters) {
          return (await load()).getClient(parameters)
        },
        async getInstance() {
          return (await load()).getInstance()
        },
        async getProvider(parameters) {
          return (await load()).getProvider(parameters)
        },
        id: 'tempoId',
        async isAuthorized() {
          const pending = load().then((tempoId) => tempoId.restore())
          restoring = pending
          try {
            return (await pending) !== undefined
          } catch (error) {
            if (restoring === pending) restoring = undefined
            throw error
          }
        },
        name: 'Tempo ID',
        onAccountsChanged(accounts) {
          if (accounts.length === 0) config.emitter.emit('disconnect')
          else
            config.emitter.emit('change', { accounts: accounts as Address[] })
        },
        onChainChanged(chainId) {
          config.emitter.emit('change', { chainId: Number(chainId) })
        },
        onDisconnect() {
          config.emitter.emit('disconnect')
        },
        async setup() {
          // A server render creates no instance, so it imports nothing, unless the app passed its
          // own. wagmi does not await `setup`, so a failed import throws again at the first call.
          if (typeof document === 'undefined' && !parameters.instance) return
          await load().catch(() => undefined)
        },
        async switchChain(parameters) {
          return (await load()).switchChain(parameters)
        },
        type: 'tempoId',
      }
    },
  )
}

export declare namespace tempoId {
  /**
   * The connector's options: the options of `TempoId.create` but `chains`, `transports`, and
   * `shouldConnect`, which the connector takes from the config, or an existing `instance`.
   */
  type Parameters<
    plugins extends readonly Plugin.Option[] = readonly Plugin.Option[],
  > =
    | Omit<
        TempoId.create.Options<plugins>,
        'chains' | 'shouldConnect' | 'transports'
      >
    | {
        /** The instance to connect, which `Accounts.create` returned with the `viem` plugin. */
        instance: TempoId.create.Instance
      }

  /** The members that the connector adds to wagmi's, such as `getInstance`. */
  type Properties<
    plugins extends readonly Plugin.Option[] = readonly Plugin.Option[],
  > = {
    /**
     * Returns the session's account and the instance's chain, and signs the user in first when the
     * instance holds no session, or with `accessKey`. wagmi's `connect` passes its parameters to
     * it, so an app passes `accessKey` and `signIn` to wagmi's `connect`.
     */
    connect<withCapabilities extends boolean = false>(
      parameters?: ConnectParameters<plugins, withCapabilities>,
    ): Promise<{
      accounts: withCapabilities extends true
        ? readonly { address: Address; capabilities: Record<string, unknown> }[]
        : readonly Address[]
      chainId: number
    }>
    /** Returns the connector's instance, and creates it on the first call. */
    getInstance(): Promise<TempoId.Instance<plugins>>
  }

  /** The parameters of the connector's `connect`, which wagmi's `connect` passes through. */
  type ConnectParameters<
    plugins extends readonly Plugin.Option[] = readonly Plugin.Option[],
    withCapabilities extends boolean = false,
  > = NonNullable<
    globalThis.Parameters<TempoId.TempoId<plugins>['connect']>[0]
  > & {
    /** Whether wagmi restores an earlier connection, which never signs in. */
    isReconnecting?: boolean | undefined
    /** Whether `accounts` holds objects with capabilities in place of addresses. */
    withCapabilities?: withCapabilities | boolean | undefined
  }

  /** The EIP-1193 provider that the connector's `getProvider` returns. */
  type Provider = TempoId.Provider
}
