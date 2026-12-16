import type { Plugin } from 'accounts'
import type { tempoId as accounts } from 'accounts/connector'

import {
  type CreateConnectorFn,
  createConnector,
} from '../connectors/createConnector.js'

/**
 * Connector for [Tempo ID](https://accounts.tempo.xyz): a wallet whose session is the connection.
 * A sign-in connects, and a sign-out disconnects.
 *
 * The connector is the `tempoId` connector of `accounts/connector`. `accounts` is an optional peer
 * dependency, so an app that uses the connector installs it. The connector imports `accounts` at
 * its first use: `setup` in a browser, or any other call. The errors that the connector throws,
 * such as `SignInRequiredError`, are exports of `accounts/connector`.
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
 * @param parameters - The options of `Accounts.create` but `account` and `chain`, and the
 *   connector's `chainId`. See the [`accounts` docs](https://accounts.tempo.xyz/docs/guides/wagmi).
 * @returns The connector.
 */
export function tempoId<const plugins extends readonly Plugin.Option[] = []>(
  parameters: tempoId.Parameters<plugins> = {},
): CreateConnectorFn<tempoId.Provider, tempoId.Properties<plugins>> {
  return createConnector<tempoId.Provider, tempoId.Properties<plugins>>(
    (config) => {
      let connector: Promise<accounts.Connector<plugins>> | undefined

      /** Returns the connector of `accounts`, which the first call imports and creates. */
      function load() {
        connector ??= import('accounts/connector').then((module) =>
          module.tempoId(parameters)(config),
        )
        return connector
      }

      return {
        async connect(parameters) {
          return (await load()).connect(parameters)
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
          return (await load()).isAuthorized()
        },
        name: 'Tempo ID',
        onAccountsChanged(accounts) {
          void load().then((connector) => connector.onAccountsChanged(accounts))
        },
        onChainChanged(chainId) {
          void load().then((connector) => connector.onChainChanged(chainId))
        },
        onDisconnect(error) {
          void load().then((connector) => connector.onDisconnect(error))
        },
        async setup() {
          // A server render creates no instance, so it imports nothing. wagmi does not await
          // `setup`, so a failed import throws again at the first call instead.
          if (typeof document === 'undefined') return
          await load()
            .then((connector) => connector.setup())
            .catch(() => undefined)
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
  /** The connector's options, as the `tempoId` of `accounts/connector` takes them. */
  type Parameters<
    plugins extends readonly Plugin.Option[] = readonly Plugin.Option[],
  > = accounts.Options<plugins>
  /** The members that the connector adds to wagmi's, such as `getInstance`. */
  type Properties<
    plugins extends readonly Plugin.Option[] = readonly Plugin.Option[],
  > = accounts.Properties<plugins>
  /** The EIP-1193 provider that the connector's `getProvider` returns. */
  type Provider = accounts.Provider
}
