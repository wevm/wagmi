import type { Accounts, Plugin, Session } from 'accounts'
import type { Connector } from 'accounts/internal'
import type { viem } from 'accounts/plugins'
import { EventEmitter } from 'eventemitter3'
import {
  type Address,
  type Chain,
  type EIP1193Provider,
  getAddress,
  type Hex,
  isAddress,
  isAddressEqual,
  numberToHex,
  ProviderDisconnectedError,
  sha256,
  stringToBytes,
  stringToHex,
  type Transport,
  UnauthorizedProviderError,
  UserRejectedRequestError,
} from 'viem'

import {
  type CreateConnectorFn,
  createConnector,
} from '../connectors/createConnector.js'
import { ChainNotConfiguredError } from '../errors/config.js'

/** The modules of `accounts` that the connector uses, which {@link load} imports. */
type Modules = {
  Accounts: typeof Accounts
  Connector: typeof Connector
  Plugin: typeof Plugin
  Session: typeof Session
  viem: typeof viem
}

/** The modules of `accounts`, once {@link load} imported them. */
let modules: Modules | undefined

/**
 * Imports the modules of `accounts`, an optional peer dependency, at the first use of a connector,
 * so an app without `tempoId` never loads it.
 */
async function load(): Promise<Modules> {
  if (modules) return modules
  const [{ Accounts, Plugin, Session }, { Connector }, { viem }] =
    await Promise.all([
      import('accounts'),
      import('accounts/internal'),
      import('accounts/plugins'),
    ])
  modules = { Accounts, Connector, Plugin, Session, viem }
  return modules
}

/** Returns the modules of `accounts`. Every entry of the connector awaits {@link load} first. */
function accounts(): Modules {
  if (!modules) throw new Error('`accounts` is not loaded yet.')
  return modules
}

/** Returns an EIP-1193 event emitter, which a provider spreads into itself. */
function createEmitter() {
  const emitter = new EventEmitter()
  return {
    addListener: emitter.addListener.bind(emitter),
    emit: emitter.emit.bind(emitter),
    eventNames: emitter.eventNames.bind(emitter),
    listenerCount: emitter.listenerCount.bind(emitter),
    listeners: emitter.listeners.bind(emitter),
    off: emitter.off.bind(emitter),
    on: emitter.on.bind(emitter),
    once: emitter.once.bind(emitter),
    removeAllListeners: emitter.removeAllListeners.bind(emitter),
    removeListener: emitter.removeListener.bind(emitter),
  }
}

/** A transaction of a wallet request, such as `eth_sendTransaction`, in its JSON-RPC form. */
type TransactionRequestRpc = Parameters<typeof Connector.fromRpc>[0]

/**
 * The connector's account has no address: the session holds no access key, and Tempo ID returned no Tempo
 * Account for the app on the connector's chain. The `connect` of {@link tempoId} throws it.
 */
export class AccountUnavailableError extends Error {
  override readonly name = 'wagmi.AccountUnavailableError'

  constructor() {
    super(
      'The session holds no access key, and Tempo ID returned no Tempo Account for the app on the chain. Sign in with `accessKey`, or on a page of a realm that creates accounts.',
    )
  }
}

/**
 * A sign-in that set no session, such as a redirect that left the page, or a dismissed browser. The
 * `connect` of {@link tempoId} throws it.
 */
export class SignInIncompleteError extends Error {
  override readonly name = 'wagmi.SignInIncompleteError'

  constructor() {
    super(
      'The sign-in set no session, such as a redirect that left the page, a dismissed browser, or the email step of a passkey. Complete the sign-in, then connect again.',
    )
  }
}

/**
 * A connection without `signIn` on an instance whose sign-in plugins each take input, such as an
 * emailed code, or, outside a page, whose sign-in plugin is `dialog`, which needs a page. The
 * `connect` of {@link tempoId} throws it before the sign-in, and sends no request. Pass `signIn`.
 */
export class SignInRequiredError extends Error {
  override readonly name = 'wagmi.SignInRequiredError'

  constructor() {
    super(
      'The connector has no sign-in plugin that signs in here without input: `email` and `backend` take input, and `dialog` needs a page. Pass `signIn` to `connect`, or add the `passkey`, `redirect`, or `device` plugin.',
    )
  }
}

/**
 * A connection that signs in on an instance without a session: outside a browser, without `store`.
 * The instance would drop the sign-in's tokens, so the `connect` of {@link tempoId} throws it before
 * the sign-in, and sends no request. Pass `store`, such as `Store.memory()`.
 */
export class StoreRequiredError extends Error {
  override readonly name = 'wagmi.StoreRequiredError'

  constructor() {
    super(
      'The instance holds no session outside a browser without `store`, so no sign-in connects. Pass `store`, such as `Store.memory()`.',
    )
  }
}

/**
 * Returns a connector whose wallet is a Tempo ID instance of
 * [`accounts`](https://github.com/tempoxyz/accounts). The instance's session is the connection: a
 * sign-in connects, and a sign-out disconnects. `accounts` is an optional peer dependency of
 * `@wagmi/core`, so an app installs it beside wagmi. The connector imports it at its first use.
 *
 * The connector takes the options of `Accounts.create` but `account` and `chain`, since a
 * connection needs the address of a Tempo Account. It creates the instance on
 * first use, with `Accounts.create`, from `options` and the connector's chain, and adds the `viem`
 * plugin over the config's `chains` and `transports`. A `viem` plugin in `plugins`, such as
 * `viem({ feeToken })`, gives its other options to that plugin. In a browser, the instance is
 * created as the config is, so the dialog's frame preloads on a page without a session. The
 * connector's chain is the config's chain of `chainId`, or the config's first chain.
 *
 * With a session and without `accessKey`, `connect` returns the session's account, with no sign-in.
 * Otherwise it runs `signIn`, or the `signIn` of the first plugin of `plugins` that signs in without
 * input: `device`, `dialog`, `passkey`, or `redirect`. An instance without a sign-in plugin holds
 * `dialog`. The `email` and `backend` plugins take input, so they need `signIn`. Outside a page,
 * `dialog` has no page to show, so a `connect` without `signIn` or another such plugin throws
 * {@link SignInRequiredError} and sends no request. Outside a browser
 * without `store`, the instance holds no session, so a sign-in throws {@link StoreRequiredError} and
 * sends no request. Outside a page, `connect` and wagmi's `reconnect` read the store again, so a
 * session that another instance saved to a shared store since, such as another process's, connects
 * with no sign-in. A `local` store with `connect`, such as `Store.memory`, tells the instance of
 * each change, so they read it no more. A session without an access key receives the Tempo Account
 * that Tempo ID selects for the app, as `accounts.account.get` returns it.
 *
 * On a page of a first-party app, wagmi's `reconnect` renews a Tempo ID session whose access key
 * expired. It calls `accounts.authorize` with no sign-in, for the same account and limits. If
 * several tabs on the store reconnect at once, one tab renews, and the others connect its session.
 *
 * If the renewal fails, such as without a Tempo ID session in the browser, wagmi stays
 * disconnected. A local session, a guest session, or a session without an access key never
 * renews. A page without a stored session sends no request.
 *
 * wagmi's actions use the instance's Viem client, so they sign as the `viem` plugin does. The
 * access key signs transactions, messages, and typed data. The account's owner signs messages and
 * typed data for a session without an access key. The client's account throws
 * `Accounts.AccessKeyRequiredError` for a transaction of a session without an access key, as the
 * `viem` plugin lists. A call that names the connected account by address as `account`, such as
 * `sendTransaction(config, { account: address, … })`, signs as a call without `account` does. A
 * call that names another account keeps it.
 *
 * On a page, a transaction that the node refuses for a low balance, a spent limit, or an access key
 * that the chain does not hold retries through wagmi's actions too. The `retry` option of the
 * `viem` plugin describes the retry.
 *
 * A session that another tab or instance saves connects wagmi at the next `connect` or
 * `reconnect`, since wagmi's storage holds the connection of the tab that wrote it last. If the
 * session's end or an expiry ended the connector's connection in this tab, the next session connects
 * at once, unless wagmi's storage names another wallet. Another tab's later write of that storage can
 * name this connector over a wallet that this tab connected after the end.
 *
 * `disconnect` signs the user out with `accounts.signOut`. A sign-out through the instance itself
 * disconnects wagmi too. Overlapping calls that end one connection emit one connector
 * `disconnect` event. If the sign-out rejects, such as for a revocation with status 0, 429, or
 * 5xx, the session still ends, and the provider emits `disconnect`. wagmi stays connected, so its
 * next `disconnect` revokes the refresh token. If that revocation receives no answer either, the
 * `disconnect` rejects too, and wagmi stays connected. A sign-out or a sign-in through the
 * instance itself ends that connection too.
 *
 * @throws {ChainNotConfiguredError} From `createConfig`, when `chainId` names no chain of the
 *   config's `chains`.
 * @throws {StoreRequiredError} From `connect`, before a sign-in outside a browser without `store`.
 * @throws {SignInRequiredError} From `connect`, before a sign-in without `signIn`, when no plugin
 *   signs in without input here, such as `dialog` outside a page.
 *
 * @example
 * ```ts
 * import { connect, createConfig, http, signMessage } from '@wagmi/core'
 * import { passkey, viem } from 'accounts/plugins'
 * import { tempoId } from '@wagmi/core/tempo'
 * import { Addresses } from 'viem/tempo'
 * import { tempo, tempoDevnet } from 'viem/tempo/chains'
 *
 * const config = createConfig({
 *   chains: [tempo, tempoDevnet],
 *   connectors: [
 *     tempoId({
 *       accessKey: () => ({
 *         expiry: '1d',
 *         limits: [{ limit: '10', token: 'ousd' }],
 *       }),
 *       chainId: tempoDevnet.id,
 *       plugins: [passkey(), viem({ feeToken: Addresses.ousd })],
 *     }),
 *   ],
 *   transports: { [tempo.id]: http(), [tempoDevnet.id]: http() },
 * })
 *
 * const { accounts } = await connect(config, {
 *   connector: config.connectors[0]!,
 * })
 * const signature = await signMessage(config, { message: 'hi' })
 * ```
 */
export function tempoId<const plugins extends readonly Plugin.Option[] = []>(
  options: tempoId.Options<plugins> = {},
): CreateConnectorFn<tempoId.Provider, tempoId.Properties<plugins>> {
  const { chainId, plugins: entries = [], ...rest } = options

  return connector<plugins>({
    chainId,
    create(config, current, hooks) {
      const { Connector, Plugin, viem } = accounts()
      // An app's own `viem` plugin, such as one with a `feeToken`, gives its options to the
      // connector's, which takes the config's `chains` and `transports` in their place.
      const flattened = Plugin.flatten(entries)
      const own = flattened.find((plugin) => plugin.id === 'viem') as
        | {
            [Connector.pluginOptions]?: viem.Options | viem.Resolver | undefined
          }
        | undefined
      const others = flattened.filter((plugin) => plugin !== own)

      // The first plugin that signs in without input signs in at `connect`. An instance without a
      // sign-in plugin holds `dialog`. Plugins such as `email` and `backend` take input, so they
      // need `signIn`.
      const ids = flattened.map((plugin) => plugin.id)
      const defaultSignIn =
        ids.find((id) => defaultSignInIds.has(id)) ??
        (ids.some((id) => Connector.signInIds.has(id)) ? undefined : 'dialog')

      let context: Plugin.Context | undefined
      const instance = Connector.create({
        ...rest,
        chain: current.id,
        // The instance switches only among the config's chains, which wagmi serves.
        chains: config.chains.map((entry) => entry.id),
        plugins: [
          others,
          viem((chainId) => {
            const options = own?.[Connector.pluginOptions]
            const base = (() => {
              if (typeof options === 'function') return options(chainId)
              // The object form names one chain: its `chain`, or the connector's chain. Other chains
              // keep their own RPC and pay their own fees, as the viem plugin's own clients do.
              const target = options?.chain?.id ?? current.id
              if (!options || chainId === target) return options
              const { relay: _relay, transport: _transport, ...other } = options
              return other
            })()
            const transport = (
              config.transports as
                | Readonly<Record<number, Transport>>
                | undefined
            )?.[chainId]
            const chain = config.chains.find((entry) => entry.id === chainId)
            return {
              ...base,
              ...(chain ? { chain } : {}),
              ...(transport ? { transport } : {}),
            }
          }),
          // Holds the instance's context, through which a session without an access key receives its
          // account.
          Plugin.from({
            hooks: { afterSignOut: () => hooks.afterSignOut() },
            id: 'wagmi',
            setup(value) {
              context = value
            },
          }),
        ],
      }) as unknown as Base
      return { context: context!, defaultSignIn, instance }
    },
  })
}

export declare namespace tempoId {
  /** The parameters of the connector's `connect`, which wagmi's `connect` passes through. */
  type ConnectParameters<
    plugins extends readonly Plugin.Option[] = readonly Plugin.Option[],
    withCapabilities extends boolean = false,
  > = {
    /**
     * The access key to request: what it may do, a function that returns it, or `false` for a
     * sign-in without an access key. With it, `connect` signs in again over a held session.
     * Defaults to the connector's `accessKey`.
     */
    accessKey?: Connector.AccessKeyOption
    /**
     * The chain, one of the config's `chains`. With another chain than the instance's, `connect`
     * selects that chain first. Defaults to the instance's chain.
     */
    chainId?: number | undefined
    /** Whether wagmi restores an earlier connection, which never signs in. */
    isReconnecting?: boolean | undefined
    /**
     * Signs the user in on the instance, such as with `instance.passkey.signIn({ accessKey })`,
     * and receives the call's `accessKey`. Defaults to the `signIn` of the first plugin that signs
     * in without input.
     */
    signIn?:
      | ((
          instance: Instance<plugins>,
          parameters: {
            /** The call's `accessKey`. Absent, the instance's `accessKey` applies. */
            accessKey: Connector.AccessKeyOption
          },
        ) => Promise<unknown>)
      | undefined
    /** Whether `accounts` holds objects with capabilities in place of addresses. */
    withCapabilities?: withCapabilities | boolean | undefined
  }

  /** The result of the connector's `connect`. */
  type ConnectReturnType<withCapabilities extends boolean = false> = {
    /** The session's account, with capabilities for `withCapabilities`. */
    accounts: withCapabilities extends true
      ? readonly {
          /** The account's address. */
          address: Address
          /** Always empty. */
          capabilities: Record<string, unknown>
        }[]
      : readonly Address[]
    /** The instance's chain. */
    chainId: number
  }

  /** The connector's instance, with the `viem` plugin. */
  type Instance<
    plugins extends readonly Plugin.Option[] = readonly Plugin.Option[],
  > = Accounts.Accounts<
    Plugin.Flatten<readonly [...plugins, ReturnType<typeof viem>]>
  >

  type Options<
    plugins extends readonly Plugin.Option[] = readonly Plugin.Option[],
  > = Omit<
    Accounts.create.Options<plugins>,
    'account' | 'chain' | 'chainId'
  > & {
    /**
     * The connector's chain, the instance's configured chain, which must be one of the config's
     * `chains`. The instance's access keys and wagmi's connection belong to it. Defaults to the
     * config's first chain.
     *
     * wagmi's `switchChain` selects another of the config's `chains` through the instance's
     * `switchChain`, and `getChainId` and wagmi's connection follow it. The instance saves the
     * selection, so a later load starts on it. The object form of a `viem` plugin in `plugins`
     * applies to the configured chain, unless it names a `chain`.
     */
    chainId?: number | undefined
  }

  /** The members that the connector adds to wagmi's. */
  type Properties<
    plugins extends readonly Plugin.Option[] = readonly Plugin.Option[],
  > = {
    /**
     * Returns the session's account and the instance's chain, and signs the user in first when the
     * instance holds no session, or with `accessKey`. wagmi's `connect` passes its parameters to
     * it, so an app passes `accessKey` and `signIn` to wagmi's `connect`.
     *
     * The read of the Tempo Account, for a session without an access key, sends the session's
     * access token. If the access token expires within 5 seconds, the read waits for the refresh
     * of `session.accessToken`. If Tempo ID refuses the live access token, the read refreshes the
     * tokens once, and reads again with the new access token. If Tempo ID also refuses the new
     * access token, the read throws that refusal, as does the refused read of any session in that
     * refresh token's rotation lineage for a minute, also in another instance on the store, such
     * as another tab. A later independent sign-in refreshes once as usual. If the store fails to
     * read or write the record of that refresh, the read throws the refusal, and sends no refresh.
     * A refused refresh token ends the session, and the read throws the refusal of the access
     * token.
     *
     * @throws {AccountUnavailableError} When the session holds no access key, and Tempo ID returned
     *   no Tempo Account for the app. A third-party client ID, such as an origin, sends no read, so
     *   it throws for every session without an access key.
     * @throws {accounts().Accounts.RequestError} When Tempo ID refuses the sign-in, or the read of the Tempo
     *   Account, as each sign-in plugin lists. If the access token is a DPoP token, and the
     *   instance holds no DPoP key or another DPoP key than the one that binds it, the read throws
     *   `invalid_dpop_proof` with status 400, and sends no request. Outside a browser, `isAuthorized`
     *   returns `false` for such a session, so wagmi's `reconnect` skips it, and `connect` signs
     *   in again. The user's denial, `access_denied` without a `reason`, throws
     *   `UserRejectedRequestError` instead.
     * @throws {ChainNotConfiguredError} With `chainId`, for a chain outside the config's `chains`.
     * @throws {accounts().Accounts.SupersededError} When a sign-out ends the session that the sign-in set, or
     *   overtakes the read of the Tempo Account, before `connect` returns. wagmi stays disconnected.
     *   A sign-in in another tab that closes the dialog throws nothing: `connect` connects that
     *   tab's session. A call whose `accessKey` names permissions throws, since that session can
     *   lack the access key.
     * @throws {SignInIncompleteError} When the sign-in set no session: a redirect that left the
     *   page, a dismissed browser, or the email step of a passkey. After a redirect, wagmi's
     *   `reconnect` connects on the page that the browser returns to.
     * @throws {SignInRequiredError} Without `signIn`, when the instance holds no session, and each
     *   of its sign-in plugins takes input, such as `email`.
     * @throws {UserRejectedRequestError} When the user closes the sign-in, such as the dialog or
     *   the popup, when a later sign-in replaces it, when another passkey prompt of the page is
     *   pending, or when the user denies the request, such as with Deny on the approval page or for
     *   a device code. A pending passkey prompt continues. It is Viem's error, with `code` 4001,
     *   as wagmi's other connectors throw it. Its `cause` holds the sign-in's `AbortError`, or the
     *   denial's `accounts().Accounts.RequestError` with `access_denied` and no `reason`. wagmi stays
     *   disconnected. A failed `connect` with `chainId` selects the earlier chain again, also in
     *   the store, unless the session changed during it. A sign-in that set no session, such as a
     *   redirect, keeps the selected chain.
     *
     * @example
     * ```ts
     * import { connect } from '@wagmi/core'
     * import { UserRejectedRequestError } from 'viem'
     *
     * // A sign-in without an access key, also over a held session.
     * await connect(config, { accessKey: false, connector })
     *
     * // A sign-in of a plugin that takes input, which receives the call's `accessKey`.
     * await connect(config, {
     *   connector,
     *   signIn: (instance, { accessKey }) =>
     *     instance.email.signIn({ accessKey, code, email: address }),
     * })
     *
     * // The user closed the sign-in, or denied the request.
     * const error = await connect(config, { connector }).catch((error) => error)
     * if (error instanceof UserRejectedRequestError) return
     * ```
     */
    connect<withCapabilities extends boolean = false>(
      parameters?: ConnectParameters<plugins, withCapabilities>,
    ): Promise<ConnectReturnType<withCapabilities>>
    /**
     * Returns the connector's instance, and creates it on the first call. The instance holds the
     * namespace of each plugin, such as `instance.email`, and the `viem` plugin's client.
     *
     * @example
     * ```ts
     * const instance = await connector.getInstance()
     * await instance.email.sendCode({ email: address })
     * ```
     */
    getInstance(): Promise<Instance<plugins>>
  }

  /**
   * The EIP-1193 provider over the instance's client, which the connector's `getProvider` returns.
   * It serves these methods with the instance, and sends every other method to the chain's RPC:
   *
   * - `eth_accounts`: the session's account, or none while signed out.
   * - `eth_chainId`: the chain's ID.
   * - `eth_requestAccounts`: the session's account, after a sign-in when the instance holds no
   *   session.
   * - `eth_sendTransaction`: the hash of the transaction, which the access key signs.
   * - `eth_signTransaction`: the serialized transaction, which the access key signs.
   * - `eth_signTypedData_v4`: the signature of the typed data.
   * - `personal_sign`: the signature of the message.
   *
   * The provider emits `accountsChanged` for a new account and `disconnect` at a sign-out.
   * A new access key for the same account on the provider's chain emits neither event.
   *
   * @throws {UnauthorizedProviderError} From `personal_sign`, `eth_signTypedData_v4`,
   *   `eth_sendTransaction`, and `eth_signTransaction`, for an address other than the session's
   *   account.
   * @throws {UserRejectedRequestError} From `eth_requestAccounts`, when the user closes the
   *   sign-in or denies the request, as the connector's `connect` does.
   */
  type Provider = EIP1193Provider
}

/**
 * The session that an account's commit settled on, or another sign-in's session, whose account the
 * read starts again for.
 */
type Settled =
  | {
      /** Another sign-in's session, which the read starts again for. */
      other: Session.Any
    }
  | {
      /** The session with its account. */
      session: Session.Any
    }

/**
 * The client's actions that sign with `account`. Viem's actions, such as `writeContract` and
 * `Actions.token.transferSync`, send through them.
 */
const signers = new Set([
  'approve',
  'approveSync',
  'deployContract',
  'sendCalls',
  'sendCallsSync',
  'sendTransaction',
  'sendTransactionSync',
  'signAuthorization',
  'signMessage',
  'signTransaction',
  'signTypedData',
  'transfer',
  'transferSync',
  'writeContract',
  'writeContractSync',
])

/**
 * The actions of a group that take `account` as their target, not their signer, such as
 * `token.getBalance` and `faucet.fundSync`.
 */
const groupReads = /^(call|estimate|fund|get|read|simulate|verify|watch)/

/** The members of a client that are its settings, not its action groups. */
const settingKeys = new Set([
  'account',
  'batch',
  'ccipRead',
  'chain',
  'tokens',
  'transport',
])

/** The wallet requests that the client of `getClient` signs for the connected account. */
const walletMethods = {
  /**
   * The requests that send a transaction and return its hash, which the client sends with its own
   * `sendTransaction`. Viem's synchronous actions send one of them, then wait for the receipt.
   * `eth_sendTransactionSync` returns a receipt, so it stays with the chain's RPC.
   */
  transaction: new Set(['eth_sendTransaction', 'wallet_sendTransaction']),
}

/** The IDs of the plugins whose `signIn` takes no input, which `connect` runs without `signIn`. */
const defaultSignInIds = new Set(['device', 'dialog', 'passkey', 'redirect'])

/** The members of every connector's instance, whatever its plugins. */
type Base = Accounts.Accounts<readonly [ReturnType<typeof viem>]>

/** The options of the connector's `connectIfChosen`. */
type ChosenOptions = {
  /**
   * Whether an expiry ended wagmi's connection of this connector before the session, so the
   * connector held the current connection. Defaults to `false`.
   */
  resumes?: boolean | undefined
}

/** The options of the connector's `saved`. */
type SavedOptions = {
  /**
   * Whether the caller's call created the instance before `saved`, such as a `connect` with
   * `chainId`, so the instance's first load is current. Defaults to `false`.
   */
  created?: boolean | undefined
  /**
   * Whether the read renews a stored session whose access key expired, as wagmi's `reconnect`
   * does on a page of a first-party app. Defaults to `false`.
   */
  renew?: boolean | undefined
}

/** The `signIn` of a sign-in plugin's namespace. */
type SignInFn = {
  signIn: (parameters: {
    accessKey: Connector.AccessKeyOption
  }) => Promise<unknown>
}

/**
 * Returns the parameters of a Viem transaction action for the transaction of a wallet request. The
 * client's account signs, so `from` never applies. JSON-RPC names the calldata `input` or `data`,
 * and Viem reads only `data`, so `input` applies when `data` is absent.
 */
function transactionOf(request: TransactionRequestRpc) {
  const {
    from: _,
    input,
    ...transaction
  } = accounts().Connector.fromRpc(request)
  return { ...transaction, data: transaction.data ?? input }
}

/**
 * Returns the address of `session`'s account, or `undefined` without an access key and an account.
 * A guest session's account is its own address.
 */
function addressOf(session: Session.Any | undefined) {
  if (session && accounts().Session.guest(session)) return session.address
  return (
    session?.accessKey?.account ??
    session?.account?.address ??
    session?.accessKeys?.[0]?.account
  )
}

/**
 * The time, in milliseconds, for which the store keeps a recovery record, well past
 * {@link recoveryWindow}, so a slow refusal of a read that started within the window still reads
 * the record on a store that enforces entry expiry.
 */
const recoveryLife = 10 * 60_000

/**
 * The time, in milliseconds, after a refresh that followed a refused account read, in which the
 * refused read of another session throws, and sends no refresh.
 */
const recoveryWindow = 60_000

/**
 * The record of the last refresh after a refused account read of the app, which every context on
 * the store reads, such as another tab. The refresh writes it under its lock, before its request.
 * The key starts with the session's name, so the record of one instance never blocks the refresh of
 * the session of another configured chain or resource set. The record holds no user ID and no token,
 * since a store can keep it after its expiry, such as IndexedDB.
 */
type Recovery = {
  /** When the refresh wrote the record, in milliseconds since the epoch. */
  at: number
  /** The SHA-256 digest of the refresh token that the refresh sent. */
  refreshToken: string
  /** The SHA-256 digest of the refused access token. */
  refused: string
  /**
   * The SHA-256 digest of the refresh token that the recovery refresh received, once committed, so
   * another instance identifies it without the rotation list.
   */
  successor?: string | undefined
}

/**
 * The account reads of the sessions of an instance, which every connector over the instance
 * shares, so the connectors of several configs share one request.
 */
type Reads = {
  /** The read in progress of each session without an address, which every caller awaits. */
  pending: WeakMap<Session.Any, Promise<Session.Any>>
  /**
   * The sessions that a refresh after a refused read issued. A refused read of such a session
   * throws, and sends no refresh, at any time.
   */
  recovered: WeakSet<Session.Any>
  /** The last read that started for each session, also after it settled. */
  started: WeakMap<Session.Any, Promise<Session.Any>>
}

/**
 * Returns whether `value` is the record of a refresh that `refreshToken` followed after a refused
 * read: the record names another refused access token than `refused`, the refused read started at
 * `sentAt` within the window after the record, and `refreshToken` matches the recorded refresh
 * token, its recorded `successor`, or follows them in `rotations`. A record dated after `sentAt`
 * came after the read started, such as after the device clock stepped backward, so it blocks
 * nothing. Unreadable, pending, or incomplete rotations since the record fail closed within the
 * window.
 */
function follows(value: unknown, options: FollowsOptions) {
  const { refreshToken, refused, rotations, sentAt } = options
  if (typeof value !== 'object' || value === null) return false
  const {
    at,
    refreshToken: recordedRefreshToken,
    refused: recorded,
    successor,
  } = value as Partial<Recovery>
  if (
    typeof at !== 'number' ||
    typeof recordedRefreshToken !== 'string' ||
    typeof recorded !== 'string' ||
    (successor !== undefined && typeof successor !== 'string')
  )
    return false
  if (recorded === refused) return false
  if (!(at <= sentAt && sentAt < at + recoveryWindow)) return false
  const digest = sha256(stringToBytes(refreshToken))
  if (digest === recordedRefreshToken) return true
  if (successor !== undefined && digest === successor) return true
  if (!rotations) return true
  const start = rotations.find((entry) => entry.from === recordedRefreshToken)
  let from: string | undefined
  let anchored = false
  if (start) {
    anchored = true
    if (start.to) {
      if (start.to === refreshToken) return true
      from = sha256(stringToBytes(start.to))
    } else if (successor !== undefined) {
      from = successor
    } else {
      return true
    }
  } else if (successor !== undefined) {
    from = successor
  }
  if (from !== undefined) {
    for (const _ of rotations) {
      const entry = rotations.find((entry) => entry.from === from)
      if (!entry) break
      anchored = true
      if (!entry.to) return true
      if (entry.to === refreshToken) return true
      from = sha256(stringToBytes(entry.to))
    }
  }
  // Without an anchor in the rotation list, a full or truncated list may have evicted the lineage
  // since the recovery, so fail closed.
  if (
    !anchored &&
    accounts().Connector.sessionLacks({ entries: rotations, since: at })
  )
    return true
  return false
}

/** The options of {@link follows}. */
type FollowsOptions = {
  /** The refresh token of the session whose account read Tempo ID refused. */
  refreshToken: string
  /** The SHA-256 digest of the access token that Tempo ID refused. */
  refused: string
  /** The store's refresh token rotations, or `undefined` when their read failed. */
  rotations: readonly Connector.Rotation[] | undefined
  /** When the refused read sent the access token, in milliseconds since the epoch. */
  sentAt: number
}

/** A refused account read of a session. */
type Refusal = {
  /** The error of the read. */
  error: unknown
  /** When the read sent the access token, in milliseconds since the epoch. */
  sentAt: number
}

/**
 * Delivers wagmi's disconnect in registration order before surfacing the first listener error.
 * EventEmitter3's public listener list omits the receiver and one-shot flag. Read its records at
 * dispatch, since a composed connector can register listeners before this factory even runs.
 */
function emitDisconnect(emitter: Parameters<CreateConnectorFn>[0]['emitter']) {
  type Listener = {
    context: unknown
    fn: (event: { uid: string }) => void
    once: boolean
  }
  const source = emitter._emitter as typeof emitter._emitter & {
    _events?: { disconnect?: Listener | Listener[] }
  }
  const records = source?._events?.disconnect
  if (!records) return emitter.emit('disconnect')

  // Additions and removals during delivery affect the next event, not this snapshot.
  const listeners = Array.isArray(records) ? records.slice() : [records]
  const event = { uid: emitter.uid }
  const errors: unknown[] = []
  for (const listener of listeners) {
    if (listener.once)
      source.removeListener('disconnect', listener.fn, undefined, true)
    try {
      listener.fn.call(listener.context, event)
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length) throw errors[0]
}

/**
 * Returns a connector over the instance that `source.create` returns. The connector calls it once,
 * at the first use of the instance.
 */
function connector<const plugins extends readonly Plugin.Option[]>(source: {
  /** The connector's chain, one of the config's `chains`. Defaults to the config's first chain. */
  chainId?: number | undefined
  create: (
    config: Parameters<CreateConnectorFn>[0],
    chain: Chain,
    hooks: {
      /** Runs after each sign-out of the instance, as the plugin hook `afterSignOut` does. */
      afterSignOut: () => void
    },
  ) => {
    context: Plugin.Context
    /** The ID of the first plugin that signs in without input, or `dialog` without a sign-in plugin. */
    defaultSignIn: string | undefined
    instance: Base
  }
}): CreateConnectorFn<tempoId.Provider, tempoId.Properties<plugins>> {
  return createConnector<tempoId.Provider, tempoId.Properties<plugins>>(
    (config) => {
      const chain = (() => {
        if (source.chainId === undefined) return config.chains[0]
        const found = config.chains.find((entry) => entry.id === source.chainId)
        if (!found) throw new ChainNotConfiguredError()
        return found
      })()
      // The listeners of the provider that follows the instance's chain, which alone receives
      // `chainChanged`.
      const emitter = createEmitter()
      // The listeners of every provider, which each receive `accountsChanged` and `disconnect`.
      // The listeners of each named chain's provider, with the read of its own chain's account.
      const named = new Map<
        ReturnType<typeof createEmitter>,
        () => Promise<readonly Address[]>
      >()
      const emitters = new Set<ReturnType<typeof createEmitter>>([emitter])
      // The providers of each named chain, and the one that follows the instance's chain, so a
      // provider's listeners stay with it.
      const providers = new Map<number | 'instance', tempoId.Provider>()
      let context: Plugin.Context | undefined
      let defaultSignIn: string | undefined
      let instance: Base | undefined
      // The account reads of the instance's sessions, which the connectors of several configs share.
      const reads: Reads = {
        pending: new WeakMap(),
        recovered: new WeakSet(),
        started: new WeakMap(),
      }
      // The clients that {@link ownAccount} returns, for each client of the instance.
      const owned = new WeakMap<object, object>()
      // The sign-outs of `disconnect` in progress. The session empties at once, but wagmi's connection
      // ends only once the sign-out settles, so a failed revocation leaves wagmi connected, and wagmi's
      // next `disconnect` calls the connector again, whose sign-out then revokes the refresh token. The
      // next sign-out or sign-in of the instance itself ends that connection too.
      let started: ReturnType<Modules['Connector']['start']> | undefined

      /** Returns the connector's machines of `connect` and `disconnect`, started at the first use. */
      function actors() {
        started ??= accounts().Connector.start()
        return started
      }

      /** Returns whether `error` is a user close or denial. */
      function isRejection(error: unknown) {
        return (
          (error as { name?: unknown } | undefined)?.name === 'AbortError' ||
          accounts().Connector.denied(error)
        )
      }

      /** Rethrows `error`, wrapped as `UserRejectedRequestError` for a user close or denial. */
      function rethrowRejection(error: unknown): never {
        // wagmi and EIP-1193 read a refused request as code 4001, which a closed dialog or popup
        // is, and so is the user's denial.
        if (isRejection(error))
          throw new UserRejectedRequestError(error as Error)
        throw error
      }

      /**
       * Returns the address of the instance's session, and signs the user in first when the instance
       * holds no session, the call names `accessKey`, or {@link foreign} names the session.
       */
      async function connectInstance(
        parameters: tempoId.ConnectParameters<plugins, boolean>,
        options: SavedOptions = {},
      ): Promise<Address> {
        const { accessKey, isReconnecting, signIn } = parameters

        // The user's denial rejects the sign-in, or, on the page that a redirect returns to, the
        // restore of its callback.
        const session = await (async () => {
          // wagmi's `reconnect` calls `isAuthorized` first, which reads the store outside a
          // page, so a reconnect takes its session without a second read.
          if (isReconnecting) return await restored()
          // The first `connect` creates the instance, here or in its `getChainId`, and its first
          // load is current, so the store is read once.
          const current = await saved(options)
          const instance = getInstance()
          // Over a session that {@link foreign} names, `connect` signs in again.
          if (current && accessKey === undefined && !foreign(current))
            return current
          // Without a session, the instance drops the sign-in's tokens, which stay live at Tempo ID.
          if (!instance.session.actor) throw new StoreRequiredError()
          // Outside a page, such as in Node or React Native, the dialog has no page to show, so the
          // first other plugin that signs in without input signs in.
          const fallback =
            typeof document === 'undefined'
              ? Object.keys(instance).find(
                  (key) => key !== 'dialog' && defaultSignInIds.has(key),
                )
              : defaultSignIn
          if (!signIn && !fallback) throw new SignInRequiredError()
          // The session machine counts each sign-in, so a count that grew shows a sign-in that set a
          // session, which a sign-out can end before the read below.
          const signIns = accounts().Connector.sessionSignIns(
            instance.session.actor.getSnapshot(),
          )
          await (signIn
            ? signIn(instance as tempoId.Instance<plugins>, { accessKey })
            : (instance as unknown as Record<string, SignInFn>)[
                fallback!
              ]!.signIn({ accessKey })
          ).catch(async (error: unknown) => {
            // Another tab's sign-in closes the dialog, and the instance holds that session, so the
            // read below connects it. That session can lack the access key that the call requests,
            // so a call with its own `accessKey` rejects.
            if (!(error instanceof accounts().Accounts.SupersededError))
              throw error
            if (accessKey !== undefined && accessKey !== false) throw error
            const next = await instance.session.get()
            if (!next || next === current) throw error
          })
          // A sign-in that returned without a session, such as at the email step of a passkey, leaves
          // the held session as it was, so only a new session completes it. A sign-out that ended the
          // sign-in's session overtakes it, as a sign-out during the account read does.
          const next = await instance.session.get()
          if (next && next !== current) return next
          if (
            accounts().Connector.sessionSignIns(
              instance.session.actor.getSnapshot(),
            ) > signIns
          )
            throw new (accounts().Accounts.SupersededError)()
          return undefined
        })().catch(rethrowRejection)
        if (!session) throw new SignInIncompleteError()

        const address = addressOf(await withAccount(session))
        if (!address) throw new AccountUnavailableError()
        return address
      }

      /**
       * Ends wagmi's connection after a sign-out of the instance itself, such as `accounts.signOut()`,
       * that follows a failed `disconnect`.
       */
      function afterSignOut() {
        if (
          !accounts().Connector.machines.held(
            actors().disconnects.getSnapshot(),
          ) ||
          context?.session.get()
        )
          return
        actors().disconnects.send({ addressed: false, type: 'session.change' })
        emitDisconnect(config.emitter)
      }

      // The account that each named chain's provider last reported.
      const reported = new WeakMap<object, Address | undefined>()

      /**
       * Emits `accountsChanged` to each named chain's provider whose own chain's account changed. A
       * failed read emits nothing, so the promise needs no other handler.
       */
      function emitNamed() {
        for (const [entry, accountsOf] of named)
          void accountsOf()
            .then((own) => {
              if (!own[0] || !isAddress(own[0], { strict: false })) {
                reported.delete(entry)
                return
              }
              const previous = reported.get(entry)
              if (previous && isAddressEqual(own[0], previous)) return
              reported.set(entry, own[0])
              entry.emit('accountsChanged', own)
            })
            .catch(() => undefined)
      }

      /** Returns the instance's chain ID, once its stored selection loads. */
      async function getChainId() {
        await loadChain()
        return getInstance().chain.get()
      }

      /** Loads the instance's stored chain selection without restoring the session. */
      async function loadChain() {
        getInstance()
        await context!.chain.load().catch(() => undefined)
      }

      /**
       * Selects the instance's chain, and returns the config's chain of it. Throws
       * {@link ChainNotConfiguredError} for a chain outside the config's `chains`.
       */
      async function switchChain(chainId: number) {
        const target = config.chains.find((entry) => entry.id === chainId)
        if (!target) throw new ChainNotConfiguredError()
        // A queued switch ends the switch of a `connect` at its start, before its `chain.change`.
        actors().connects.send({ type: 'chain.switch' })
        await getInstance().switchChain({ chainId })
        return target
      }

      /** Returns the address of the instance's session as a list, empty while signed out. */
      async function getAccounts(): Promise<readonly Address[]> {
        const address = addressOf(await restoredSession())
        return address ? [address] : []
      }

      /** Returns the instance, and creates it on the first call. */
      function getInstance(): Base {
        if (instance) return instance
        const created = source.create(config, chain, { afterSignOut })
        context = created.context
        defaultSignIn = created.defaultSignIn
        instance = created.instance
        // wagmi and the providers' listeners follow the instance's chain, also a switch through the
        // instance itself.
        instance.chain.subscribe((chainId) => {
          actors().connects.send({ chainId, type: 'chain.change' })
          config.emitter.emit('change', { chainId })
          emitter.emit('chainChanged', numberToHex(chainId))
        })
        instance.session.subscribe((session, previous) => {
          // A switch moves the session to its chain with the same tokens, so only another session,
          // such as a sign-in or a sign-out, ends the switch of a `connect`.
          if (session?.accessToken !== previous?.accessToken)
            actors().connects.send({ type: 'session.change' })
          // An authorization empties a saved session whose access key expired, and renews it. wagmi
          // stays connected, or reconnecting, until the authorization returns.
          if (
            !session &&
            instance!.session.status.get().status === 'reauthorizing'
          )
            return
          const snapshot = actors().disconnects.getSnapshot()
          // The expiry ended wagmi's connection already, so the read that empties the session ends
          // nothing again, and a new session of the same account connects wagmi again.
          const ended = accounts().Connector.machines.expired(snapshot)
          if (!session && ended)
            return actors().disconnects.send({ type: 'session.clear' })
          const shown = ended ? undefined : addressOf(previous)
          // `disconnect` ends wagmi's connection once its sign-out settles. The provider's listeners
          // receive the end of the session at once.
          if (!session && accounts().Connector.machines.signingOut(snapshot))
            return onSignOut()
          // wagmi can hold the account of a session that `disconnect` ended, which a new session replaces.
          const stale = accounts().Connector.machines.stale(snapshot)
          const next = addressOf(session)
          if (session)
            actors().disconnects.send({
              addressed: next !== undefined,
              type: 'session.change',
            })
          if (session && !next) {
            // A session without an access key or an account, such as a dialog's sign-in without an
            // access key, has no address until its account is read. The account's commit notifies
            // this subscriber again.
            if (shown) endSession()
            else if (stale) emitDisconnect(config.emitter)
            // A failed read leaves wagmi disconnected, and `connect` reads the account again.
            void withAccount(session).catch(() => undefined)
            return
          }
          if (next === shown) {
            // A named chain's account can change alone, such as at a retry on its chain.
            if (session) emitNamed()
            return
          }
          // After an expiry ended wagmi's connection here, also after a read emptied the expired
          // session, the account's next session connects.
          if (next)
            onAccountsChanged([next], {
              resumes: accounts().Connector.machines.resumes(snapshot),
            })
          else endSession()
        })
        // A renewal that ends without a session ends the session that the subscriber kept: an
        // authorization that finds no Tempo ID session, or a sign-out during the renewal, which moves
        // the status to `pending` until the authorization returns.
        context!.session.status.subscribe((status, previous) => {
          // At its access keys' expiry, the instance keeps the session until a read empties it, and
          // the status signs out at once, so wagmi's connection ends with the status. An
          // authorization in progress keeps wagmi connected until it returns.
          const snapshot = instance!.session.actor?.getSnapshot()
          if (
            status.status === 'signedOut' &&
            snapshot &&
            accounts().Connector.sessionExpired(snapshot)
          ) {
            const event = { type: 'session.expire' } as const
            const expires = actors().disconnects.getSnapshot().can(event)
            actors().disconnects.send(event)
            if (expires) onDisconnect()
          }
          if (
            previous.status === 'reauthorizing' &&
            status.status !== 'reauthorizing' &&
            status.status !== 'signedIn' &&
            addressOf(previous.session)
          ) {
            // A renewal that ends before a read empties the held expired session leaves the expiry's
            // end of wagmi's connection as it is, so that read ends nothing again.
            if (snapshot && accounts().Connector.sessionExpired(snapshot))
              return
            // The expiry ended wagmi's connection already, so a failed renewal ends nothing again.
            if (
              accounts().Connector.machines.expired(
                actors().disconnects.getSnapshot(),
              )
            )
              return actors().disconnects.send({ type: 'session.clear' })
            endSession()
          }
        })
        return instance
      }

      /**
       * Returns the result of `client`'s own action for a wallet request from `client`'s account, such
       * as `eth_sendTransaction`, or `undefined` for any other request.
       */
      function walletRequest(
        client: object,
        parameters: { method: string; params?: unknown },
      ) {
        const params = (parameters.params ?? []) as readonly unknown[]
        const from = (() => {
          if (
            walletMethods.transaction.has(parameters.method) ||
            parameters.method === 'eth_signTransaction'
          )
            return (params[0] as { from?: unknown } | undefined)?.from
          if (parameters.method === 'personal_sign') return params[1]
          if (parameters.method === 'eth_signTypedData_v4') return params[0]
          return undefined
        })()
        if (typeof from !== 'string' || !isAddress(from, { strict: false }))
          return undefined
        // The client's account reads the session at each use, and throws while signed out.
        const current = (() => {
          try {
            return (client as { account?: { address?: Address } }).account
              ?.address
          } catch {
            return undefined
          }
        })()
        if (!current || !isAddressEqual(from, current)) return undefined
        // The client's own actions send their requests through the client's `request`, which applies
        // the signal of a scope, and retry for a new access key as the client's actions do.
        const actions = client as {
          sendTransaction: (parameters: unknown) => Promise<unknown>
          signMessage: (parameters: unknown) => Promise<unknown>
          signTransaction: (parameters: unknown) => Promise<unknown>
          signTypedData: (parameters: unknown) => Promise<unknown>
        }
        if (parameters.method === 'personal_sign')
          return actions.signMessage({ message: { raw: params[0] as Hex } })
        if (parameters.method === 'eth_signTypedData_v4') {
          const typedData = params[1]
          return actions.signTypedData(
            typeof typedData === 'string' ? JSON.parse(typedData) : typedData,
          )
        }
        const transaction = transactionOf(params[0] as TransactionRequestRpc)
        if (parameters.method === 'eth_signTransaction')
          return actions.signTransaction(transaction)
        return actions.sendTransaction(transaction)
      }

      /**
       * Returns `client`, whose actions sign with the client's account also for a call that names that
       * account by address, as wagmi's actions pass the connected address. Viem reads an address as an
       * account of the node, which holds no access key, so the call would reach the chain's RPC. A call
       * that names another account keeps it.
       */
      function ownAccount<value extends object>(client: value): value {
        /** Returns `args` without an `account` that names the client's account by address. */
        function strip(args: readonly unknown[]) {
          const [parameters, ...rest] = args
          if (!parameters || typeof parameters !== 'object') return args
          // A coordinated authorization, such as `accessKey.signAuthorization` with `owner`, names
          // the account to authorize as `account`, and its `owner` signs.
          if ('owner' in parameters) return args
          const { account, ...other } = parameters as { account?: unknown }
          const address = (() => {
            if (typeof account === 'string') return account
            const entry = account as { address?: unknown; type?: unknown }
            if (entry?.type === 'json-rpc' && typeof entry.address === 'string')
              return entry.address
            return undefined
          })()
          if (!address || !isAddress(address, { strict: false })) return args
          // The client's account reads the session at each use, and throws while signed out. Without a
          // session, such as after a failed `disconnect`, the call drops the address too, so it
          // rejects with the account's error instead of at the RPC.
          const current = (() => {
            try {
              return (client as { account?: { address?: Address } }).account
                ?.address
            } catch {
              return 'signedOut' as const
            }
          })()
          if (current === 'signedOut') return [other, ...rest]
          if (!current || !isAddressEqual(address, current)) return args
          return [other, ...rest]
        }

        /** Returns `fn`, called without an `account` that names the client's account by address. */
        // biome-ignore lint/complexity/noBannedTypes: an action of any signature
        function signer(fn: Function, object: object) {
          // A function proxy keeps the action's own members, such as `transfer.estimateGas`.
          return new Proxy(fn, {
            apply: (target, _, args: readonly unknown[]) =>
              Reflect.apply(target, object, strip(args)),
          })
        }

        /** Returns an action group, such as `token`, whose writes sign as the client's own actions do. */
        function group(value: object): object {
          const cached = owned.get(value)
          if (cached) return cached
          const wrapped = new Proxy(value, {
            get(object, key, receiver) {
              const member = Reflect.get(object, key, receiver)
              // A read, such as `getBalance`, reads `account` as its target, so it keeps it.
              if (typeof key !== 'string' || typeof member !== 'function')
                return member
              if (groupReads.test(key)) return member
              return signer(member, object)
            },
          })
          owned.set(value, wrapped)
          return wrapped
        }

        const cached = owned.get(client)
        if (cached) return cached as value
        const wrapped = new Proxy(client, {
          get(object, key, receiver) {
            const member = Reflect.get(object, key, receiver)
            if (typeof key !== 'string') return member
            // An action that Viem's tree-shakable actions call with the address as a JSON-RPC
            // account, such as `token.grantRoles`, sends a wallet request from it. The connector's
            // provider signs the request of the connected account with the access key.
            if (key === 'request' && typeof member === 'function')
              return (
                parameters: { method: string; params?: unknown },
                ...rest: readonly unknown[]
              ) => {
                const signed = walletRequest(object, parameters)
                if (signed) return signed
                return Reflect.apply(member, object, [parameters, ...rest])
              }
            // A client that `extend` or `scope` returns, such as wagmi's `getWalletClient`, signs
            // the same way.
            if (
              (key === 'extend' || key === 'scope') &&
              typeof member === 'function'
            )
              return (...args: readonly unknown[]) =>
                ownAccount(Reflect.apply(member, object, args) as object)
            // Viem binds the actions of a group to the client, so the group strips `account` itself.
            // The client's settings, such as `account`, stay as they are, so the retry of the viem
            // plugin finds the client's own account by identity.
            if (member && typeof member === 'object' && !settingKeys.has(key))
              return group(member)
            // Only an action that signs reads `account` as its signer. A read, such as `verifyHash`,
            // reads it as its target, so it keeps it.
            if (!signers.has(key) || typeof member !== 'function') return member
            return signer(member, object)
          },
        })
        owned.set(client, wrapped)
        return wrapped
      }

      /**
       * Returns the EIP-1193 provider over the instance's client of `chainId`, created once. Without
       * `chainId`, the provider follows the instance's chain at each request.
       */
      function getProvider(chainId: number | undefined): tempoId.Provider {
        const cached = providers.get(chainId ?? 'instance')
        if (cached) return cached
        const chainOf = () => chainId ?? getInstance().chain.get()

        /**
         * Returns the address that the provider's client signs as on its chain, which can differ from
         * the instance chain's. Empty while signed out.
         */
        async function accountsOf(): Promise<readonly Address[]> {
          const address = (await restoredSession()) && currentAddress()
          if (address) return [address]
          reported.delete(listeners)
          return []
        }

        /** Returns the account of the held session on the provider's chain, without a restore. */
        function currentAddress() {
          try {
            return getInstance().viem({ chainId: chainOf() }).account?.address
          } catch {
            return undefined
          }
        }

        /**
         * Returns the client of the provider's chain once `address` is the address that it signs as,
         * and throws otherwise. The chain resolves once, after the session and the stored chain load,
         * so the check and the request use one client.
         */
        async function own(address: unknown) {
          await restored()
          const client = getInstance().viem({ chainId: chainOf() })
          // The client's account reads the session at each use, and throws while signed out.
          const current = (() => {
            try {
              return client.account?.address
            } catch {
              return undefined
            }
          })()
          // A string that is no address, such as a message in the address's position, is no account
          // of the session either.
          if (
            typeof address === 'string' &&
            current &&
            isAddress(address, { strict: false }) &&
            isAddressEqual(address, current)
          )
            return client
          throw new UnauthorizedProviderError(
            new Error(
              `Invalid account: ${String(address)} is not the session's account. Sign with the connected account.`,
            ),
          )
        }

        const listeners = chainId === undefined ? emitter : createEmitter()
        const provider = {
          ...listeners,
          async request(parameters: {
            method: string
            params?: unknown
          }): Promise<unknown> {
            const params = (parameters.params ?? []) as readonly unknown[]
            switch (parameters.method) {
              case 'eth_accounts':
                return accountsOf()
              case 'eth_chainId':
                // The stored chain loads before the provider reports it, without restoring the
                // session.
                if (chainId === undefined) await loadChain()
                return numberToHex(chainOf())
              case 'eth_requestAccounts':
                await connectInstance({})
                return accountsOf()
              case 'eth_sendTransaction': {
                const request = params[0] as TransactionRequestRpc
                const client = await own(request.from)
                return client.sendTransaction(transactionOf(request) as never)
              }
              case 'eth_signTransaction': {
                const request = params[0] as TransactionRequestRpc
                const client = await own(request.from)
                return client.signTransaction(transactionOf(request) as never)
              }
              case 'eth_signTypedData_v4': {
                const client = await own(params[0])
                const typedData = params[1]
                return client.signTypedData(
                  (typeof typedData === 'string'
                    ? JSON.parse(typedData)
                    : typedData) as never,
                )
              }
              case 'personal_sign': {
                const client = await own(params[1])
                return client.signMessage({
                  message: { raw: params[0] as Hex },
                })
              }
              default:
                // The following provider reads the chain once the stored selection loads.
                if (chainId === undefined) await loadChain()
                return getInstance()
                  .viem({ chainId: chainOf() })
                  .request(parameters as never)
            }
          },
        } as unknown as tempoId.Provider
        // The app's chain resolver can request this provider while its account is being seeded.
        providers.set(chainId ?? 'instance', provider)
        emitters.add(listeners)
        if (chainId !== undefined) {
          named.set(listeners, accountsOf)
          // A provider created after connect missed the session's first account notification.
          const session = context?.session.get()
          if (session) {
            // Resolve the same signer as the client, without starting a client or its background work.
            try {
              const instance = getInstance()
              const options = instance.viem[
                accounts().Connector.settings as never
              ] as viem.Settings
              if (
                !accounts().Session.expired(session) &&
                options.chain(chainId)
              ) {
                const address = accounts().Session.guest(session)
                  ? accounts().Connector.guestAccount(instance.config, {
                      session,
                    }).address
                  : accounts().Connector.signer(instance.config, session, {
                      chainId,
                      signer: 'fallback',
                    })?.address
                if (address && isAddress(address, { strict: false }))
                  reported.set(listeners, address)
              }
            } catch {
              // An unreadable saved signer reports no account until a valid session replaces it.
            }
          }
        }

        return provider
      }

      /**
       * Emits the change of the session's accounts to wagmi and to the providers' listeners. wagmi
       * reads `change` only for a connection of this connector, and `connect` without one, so a
       * sign-in through the instance itself connects wagmi too. `options.resumes` connects a session
       * that another context saved after an expiry ended wagmi's connection here.
       */
      function onAccountsChanged(
        accounts: readonly string[],
        options: ChosenOptions = {},
      ) {
        if (accounts.length === 0) return onDisconnect()
        const addresses = accounts.map((account) => getAddress(account))
        config.emitter.emit('change', { accounts: addresses })
        emitter.emit('accountsChanged', addresses)
        emitNamed()
        // wagmi's `connect` makes this connector the current one, so it follows only when no other
        // connector holds the current connection, never over another wallet. A failed read of
        // wagmi's storage counts as none, so the promise needs no other handler.
        void connectIfChosen(addresses, options)
      }

      /**
       * Emits wagmi's `connect` unless another connector holds wagmi's current connection. A session
       * that another context saved connects only with `options.resumes`.
       */
      async function connectIfChosen(
        addresses: readonly Address[],
        options: ChosenOptions = {},
      ) {
        // Without storage, the connector cannot read wagmi's current connection, so it connects
        // nothing, never over another wallet. `connect` and `reconnect` connect it.
        if (!config.storage) return
        // wagmi's storage holds the state of the context that wrote it last, such as another tab of
        // the page, so for a session that another context saved, it does not name this context's
        // current connection. `connect` and `reconnect` connect such a session. A connection of this
        // connector that the session's end ended here resumes with it.
        const { actor } = getInstance().session
        if (
          !options.resumes &&
          actor &&
          accounts().Connector.sessionAdopted(actor.getSnapshot())
        )
          return
        // wagmi persists its state, whose `current` names the connection that its actions use.
        // A resumed connection still yields to a wallet that wagmi's storage names, such as one that
        // the tab connected after the end.
        const store = await (async () =>
          (await config.storage?.getItem('store')) as
            | {
                state?: {
                  connections?: Map<string, { connector?: { id?: string } }>
                  current?: string | null
                }
              }
            | null
            | undefined)().catch(() => undefined)
        const current = store?.state?.current
        const holder = current
          ? store?.state?.connections?.get?.(current)?.connector?.id
          : undefined
        if (holder && holder !== 'tempoId') return
        // A sign-out or another sign-in can complete during the read, so only the session that the
        // instance still holds connects.
        const session = context?.session.get()
        const held = addressOf(session)
        if (!held || !isAddressEqual(held, addresses[0]!)) return
        // `isAuthorized` refuses such a session, so a late read connects it neither.
        if (foreign(session!)) return
        actors().disconnects.send({ type: 'connection.start' })
        config.emitter.emit('connect', {
          accounts: addresses,
          chainId: getInstance().chain.get(),
        })
      }

      /**
       * Returns whether `session` is a session outside a browser whose tokens another DPoP key binds,
       * such as the DPoP key of an earlier run that the store did not keep. Every request refuses its
       * tokens, and no other context holds that DPoP key, so wagmi connects to no such session. A
       * page or a worker keeps it, since another context of the browser can hold that DPoP key.
       */
      function foreign(session: Session.Any) {
        return (
          accounts().Session.tempoId(session) &&
          accounts().Connector.page() === undefined &&
          accounts().Connector.unbound(getInstance().config, session)
        )
      }

      /**
       * Ends wagmi's connection at the end of the instance's session outside `disconnect`, such as
       * another tab's sign-out, so the next session resumes a connection that this connector held.
       */
      function endSession() {
        actors().disconnects.send({ type: 'session.end' })
        onDisconnect()
      }

      /** Emits the end of the session to wagmi and to the providers' listeners. */
      function onDisconnect() {
        emitDisconnect(config.emitter)
        onSignOut()
      }

      /** Emits the end of the session to the providers' listeners. */
      function onSignOut() {
        const error = new ProviderDisconnectedError(
          new Error('The user signed out.'),
        )
        for (const entry of emitters) entry.emit('disconnect', error)
        // A later sign-in of the same account reports it again to each named chain's provider.
        for (const [entry] of named) reported.delete(entry)
      }

      /**
       * Returns the instance's session once an authorization in progress returns, such as the page's
       * restore with `reauthorize`, so wagmi stays reconnecting while the status is `pending` or
       * `reauthorizing`.
       */
      async function restored(
        options: Pick<SavedOptions, 'renew'> = {},
      ): Promise<Session.Any | undefined> {
        const instance = getInstance()
        // On a page of a first-party app, as the `react` plugin's first render does, wagmi's
        // `reconnect` renews a stored session whose access key expired. Every other read empties it.
        const renews =
          options.renew &&
          typeof document !== 'undefined' &&
          !accounts().Connector.thirdParty(instance.config.clientId)
        // A plain read comes first, so a page without an expired session opens no authorization and
        // its status stays `signedOut`.
        const read = await instance.session.get()
        const session =
          !read && renews && renewable()
            ? await instance.session.get({ reauthorize: renew })
            : read
        const { actor } = instance.session
        if (session || !actor) return session
        // `waitFor` resolves at once for a snapshot that is settled already.
        await accounts().Connector.settled(actor)
        return instance.session.status.get().session
      }

      /** Returns {@link restored}, treating a user close or denial as signed out. */
      function restoredSession() {
        return restored().catch((error: unknown) => {
          if (isRejection(error)) return undefined
          throw error
        })
      }

      /**
       * Returns the expired access key that {@link renew} requests again: the access key of a Tempo ID
       * session that the instance holds as renewing. A local or guest session keeps its own sign-in,
       * and a session without an access key gains none. An access key without a signer or a lifetime
       * cannot be requested again.
       */
      function renewable() {
        const renewing = context!.session.renewing()
        if (!renewing || !accounts().Session.tempoId(renewing)) return undefined
        const { accessKey } = renewing
        if (
          !accessKey?.lifetime ||
          !accounts().Connector.accessKeyHeld(accessKey)
        )
          return undefined
        return accessKey
      }

      /**
       * Renews the expired session of {@link renewable} through the instance's `authorize`, and
       * returns the new session. It names the expired access key's account, so Tempo ID refuses it
       * for another user. Without the instance's `accessKey`, it requests the expired access key's
       * permissions for the same lifetime, and keeps that lifetime in the session; with one, it
       * requests the instance's `accessKey`. A sign-out or sign-in during the renewal overtakes it.
       * Without such a session, it sends no request. A failed renewal returns `undefined`.
       */
      async function renew(): Promise<Session.Any | undefined> {
        const accessKey = renewable()
        if (!accessKey) return undefined
        const result = await getInstance()
          .authorize({ account: accessKey.account })
          .catch(() => undefined)
        if (!result) return undefined
        const { upgradeAvailable: _, ...session } = result
        return session
      }

      /**
       * Returns the instance's session as {@link restored} does. Outside a page, no message tells the
       * instance of another context's change, such as another process's sign-in or sign-out on a
       * shared store, so it reads the store again, unless the call came during the instance's first
       * load, whose read is current. A page's other tabs send that message, so a page reads nothing
       * more. Nor does a `local` store with `connect`, such as `Store.memory`: no other process holds
       * its values, and every other instance on it posts each saved change through `connect`.
       */
      async function saved(
        options: SavedOptions = {},
      ): Promise<Session.Any | undefined> {
        // A call that creates the instance, such as the `isAuthorized` of the first `reconnect`,
        // starts its first load, whose read comes after the call starts, so it reads no more. A load
        // that started before the call can miss another context's later change.
        const created = instance === undefined
        const { actor } = getInstance().session
        const loading =
          created && actor
            ? !accounts().Connector.sessionLoaded(actor.getSnapshot())
            : false
        const session = await restored(options)
        if (typeof document !== 'undefined') return session
        if (loading || options.created) return session
        const store = accounts().Connector.store(context!.config.store)
        if (store?.local && store.connect) return session
        // A held session can be stale: another context can end it, or save one that replaces it.
        // A failed read keeps the held session, or leaves none. No commit follows the adoption, so the
        // reload runs the plugins' hooks.
        return await context!.session
          .reload({ hooks: true })
          .catch(() => session)
      }

      /**
       * Returns `session`, with the Tempo Account that Tempo ID selects for the app when it holds no
       * access key and no account, such as after a dialog's sign-in without an access key. The
       * session's subscriber and `connect` both read the account of a new session, so concurrent
       * reads of one session share one request.
       */
      function withAccount(held: Session.Any): Promise<Session.Any> {
        if (addressOf(held)) return Promise.resolve(held)
        const pending = reads.pending.get(held)
        if (pending) return pending
        const read = readAccount(held).finally(() => reads.pending.delete(held))
        reads.pending.set(held, read)
        reads.started.set(held, read)
        return read
      }

      /**
       * Returns the account of `session`, which replaced the session of a read, as {@link withAccount}
       * does. The subscriber started the read of `session` at its commit, in any connector over the
       * instance, so the call joins that read, also once it settled, and sends no second request.
       */
      function joinRead(session: Session.Any): Promise<Session.Any> {
        return reads.started.get(session) ?? withAccount(session)
      }

      /**
       * Returns the account of the instance's session after Tempo ID refused the access token of
       * `held` at its account read. Tempo ID refuses a live access token when the user's Tempo ID
       * session ended elsewhere, or the device clock is slow. One refresh tells the cases apart, as
       * `account.get` does. The read of the refreshed session, which the subscriber starts, ends this
       * one. Throws the refusal when no refresh follows it.
       */
      async function recover(
        held: Session.Any,
        refusal: Refusal,
      ): Promise<Session.Any> {
        const { error, sentAt } = refusal
        if (
          !(error instanceof accounts().Accounts.RequestError) ||
          error.reason !== 'invalid_token'
        )
          throw error
        // A refresh beside the read can replace the refused token, and the read of the new session
        // ends this one. A commit that keeps the token, such as of the account that another read
        // saved, replaces nothing.
        const current = context!.session.get()
        if (!current) throw error
        if (current.accessToken !== held.accessToken) return joinRead(current)
        // The refused read of a session that a refresh after a refusal issued throws, so the reads of
        // successive sessions never refresh without end.
        const { refreshToken } = held
        if (!refreshToken || reads.recovered.has(held)) throw error
        // Every context on the store reads the record of the last refresh after a refusal, such as
        // another tab. A failed read of the record sends no refresh, since the record can name the
        // refusal that this session followed.
        const store = accounts().Connector.store(context!.config.store)
        const key = `${context!.session.name}:recovery`
        const refused = sha256(stringToBytes(held.accessToken))
        const [stored, rotations] = await Promise.all([
          store?.getItem(key).catch(() => {
            throw error
          }),
          context!.session.rotations(),
        ])
        if (follows(stored, { refreshToken, refused, rotations, sentAt }))
          throw error
        // Another read's refresh can commit its session while the record loads.
        const replaced = context!.session.get()
        if (!replaced) throw error
        if (replaced.accessToken !== held.accessToken) return joinRead(replaced)
        // The refresh sends only the refresh token of `held`, so the tokens of another user's sign-in
        // never rotate. The record lands under the lock, before the request, so a context that reads
        // the refreshed session reads the record too. A failed write sends no request. A refused
        // refresh token ends the session, and the read throws its own refusal. Any other failure of
        // the refresh, such as a network error, keeps the session, and the read throws that failure.
        let written: Recovery | undefined
        const latest = await context!.session
          .refresh({
            after(session) {
              // Only the session that this refusal's own refresh issued is marked recovered, so a
              // joined refresh or adopted tokens from another context keep their own recovery and
              // expiry refresh. Runs before subscribers, so the replacement read sees the mark.
              if (
                accounts().Session.subject(session) ===
                accounts().Session.subject(held)
              )
                reads.recovered.add(session)
              // Persist the successor refresh token's digest beside the commit's store writes, so
              // another instance identifies the recovered session even if the rotation write fails
              // or earlier rotations leave the list.
              if (!written || !session.refreshToken || !store) return
              const successor = sha256(stringToBytes(session.refreshToken))
              try {
                return store
                  .setItem(
                    key,
                    { ...written, successor },
                    { expiresAt: written.at + recoveryLife },
                  )
                  .catch(() => undefined)
              } catch {
                return undefined
              }
            },
            async before() {
              const recovery: Recovery = {
                at: Date.now(),
                refreshToken: sha256(stringToBytes(refreshToken)),
                refused,
              }
              await store
                ?.setItem(key, recovery, {
                  expiresAt: recovery.at + recoveryLife,
                })
                .catch(() => {
                  throw error
                })
              written = recovery
            },
            refreshToken,
          })
          .then(
            () => context!.session.get(),
            (failure: unknown) => {
              if (
                !(failure instanceof accounts().Accounts.RequestError) ||
                failure.code !== 'invalid_grant' ||
                context!.session.get()
              )
                throw failure
              return undefined
            },
          )
        if (!latest || latest.accessToken === held.accessToken) throw error
        return joinRead(latest)
      }

      /** The longest wait of an account read for another read of the same token, in milliseconds. */
      const readWait = 10_000

      /**
       * Runs `fn`, the read of the Tempo Account with `accessToken`, after each earlier read with the
       * token settles, also of other instances on the store: across a browser's tabs through Web
       * Locks, else through the lock of a `local` store, such as `Store.memory`. A store that
       * processes share, such as `Store.redis`, holds no such lock, so each instance reads on its own,
       * and the lock adds no round trip. A read of another token runs beside it. `fn` receives whether
       * another read can have saved the account first: with Web Locks, only after a wait for one. A
       * wait longer than `readWait`, such as behind a stalled response, reads on its own.
       */
      async function readOnce<value>(
        accessToken: string,
        fn: (waited: boolean) => Promise<value>,
      ): Promise<value> {
        const key = `${context!.session.name}:account:${sha256(stringToHex(accessToken))}`
        const locks = (
          globalThis.navigator as { locks?: LockManager } | undefined
        )?.locks
        // A wait that ends, such as behind a stalled response, reads on its own, as without the lock.
        let started = false
        const waited = <result>(wait: Promise<result>) =>
          wait.catch((error: unknown) => {
            if (started) throw error
            return fn(false)
          })
        const run = (waited: boolean) => {
          started = true
          return fn(waited)
        }
        // React Native has no `AbortSignal.timeout`, so a timer aborts the wait, and the timer stops
        // once the wait settles, so it never keeps a process alive.
        const bounded = <result>(
          wait: (signal: AbortSignal) => Promise<result>,
        ) => {
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), readWait)
          return waited(wait(controller.signal)).finally(() =>
            clearTimeout(timer),
          )
        }
        // A lone read takes the free lock at once, and reads nothing more from the store.
        if (locks)
          return locks.request(key, { ifAvailable: true }, (lock) =>
            lock
              ? run(false)
              : bounded((signal) =>
                  locks.request(key, { signal }, () => run(true)),
                ),
          )
        const store = accounts().Connector.store(context!.config.store)
        if (store?.local && store.lock)
          return bounded((signal) =>
            store.lock!(key, () => run(true), { signal }),
          )
        return fn(false)
      }

      /**
       * Returns the Tempo Account that the store holds beside `accessToken` on `chainId`, such as the
       * one that another instance's read saved, or `undefined`. The store is read only when
       * `readOnce` says that another read can have saved it.
       */
      async function sharedAccount(
        accessToken: string,
        chainId: number,
        waited: boolean,
      ) {
        if (!waited) return undefined
        const store = accounts().Connector.store(context!.config.store)
        const [saved, selected] = await Promise.all([
          context!.session.stored().catch(() => undefined),
          // The stored selection as saved: `chain.stored` reads a selection outside the instance's
          // chains as the configured chain, of which another instance's read saved no account.
          Promise.resolve(
            store?.getItem(`${context!.session.name}:chain`),
          ).catch(() => null),
        ])
        if (!saved || saved.accessToken !== accessToken) return undefined
        // An account saves beside the session only on the stored selection, else on the configured
        // chain, which the session's key names, so every instance on the key shares it.
        const chain = selected ?? context!.chain.configured
        if (chain !== chainId) return undefined
        return saved.account
      }

      /** Reads the account of `held`, a session without an address, as {@link withAccount} returns it. */
      async function readAccount(held: Session.Any): Promise<Session.Any> {
        // Tempo ID returns the Tempo Account only for a first-party app's access token, and the page of
        // a third-party app has no CORS grant for the read, so the read sends no request.
        if (accounts().Connector.thirdParty(getInstance().config.clientId))
          return held
        if (!accounts().Session.tempoId(held)) return held
        // The session's access token authenticates the read, so it returns the account of the
        // session's user, also on a page of another site, which sends no Tempo ID cookie. A token
        // that another DPoP key binds throws without a request, as every other request with the
        // session's token does. Only a token that expires within 5 seconds waits for the refresh of
        // `session.accessToken`. A refresh beside the read would commit a session without an
        // account, whose own read would send a second request.
        const accessToken = await (async () => {
          // A session that a refresh after a refused read issued sends the access token that Tempo ID
          // issued while it holds, also within 5 seconds of its expiry, so the read never rotates the
          // tokens a second time. An expired one refreshes, as every other session does.
          const live = reads.recovered.has(held)
            ? held.expiresAt > Date.now()
            : held.expiresAt - 5_000 > Date.now()
          if (live) {
            accounts().Connector.checkBound(getInstance().config, {
              accessToken: held.accessToken,
            })
            return held.accessToken
          }
          return getInstance()
            .session.accessToken()
            .catch((error: unknown) => {
              // A sign-out or another user's sign-in during the refresh ends this read, and the
              // checks below end it, or hand it to the session that the instance holds.
              if (error instanceof accounts().Accounts.SignedOutError)
                return undefined
              throw error
            })
        })()
        // A sign-in can complete while the session refreshes, so the account goes only to the
        // session that the instance holds. A sign-out ends the read. A refresh commits a new
        // session, whose own read the subscriber starts, so this read joins it.
        const current = context!.session.get()
        if (!current) throw new (accounts().Accounts.SupersededError)()
        if (current !== held) return joinRead(current)
        if (!accessToken) throw new (accounts().Accounts.SupersededError)()
        // The account belongs to the chain of the read, which a switch can leave during it.
        const chainId = getInstance().chain.get()
        // Instances that share the store, such as the tabs that a browser restores at once, read the
        // account of one access token one at a time, so a later one takes the account that the first
        // one saved beside the token, and sends no request.
        const result = await readOnce(accessToken, async (waited) => {
          const shared = await sharedAccount(accessToken, chainId, waited)
          // The window of a recovery's record counts to the start of the read, so a slow refusal
          // never opens a second refresh.
          const sentAt = Date.now()
          const read = shared
            ? { account: shared }
            : await getInstance()
                .account.get({ accessToken, chainId })
                .then(
                  (account) => ({ account }),
                  (error: unknown) => ({ error, sentAt }),
                )
          if ('error' in read) return read
          const { account } = read
          if (!account) return { none: true as const }
          return await commitAccount(account, { shared: !!shared })
        })
        // A refused read releases the share before its refresh, whose session reads its own account.
        if ('error' in result)
          return recover(held, { error: result.error, sentAt: result.sentAt })
        if ('none' in result) return held
        return 'other' in result ? withAccount(result.other) : result.session

        /**
         * Commits `account` under the lock that a refresh takes, onto the session that the instance
         * holds then, so it never overtakes a refresh's tokens. Another sign-in's session reads its own
         * account, outside the lock, since a refresh takes the lock.
         */
        function commitAccount(
          account: NonNullable<Session.Any['account']>,
          options: { shared: boolean },
        ) {
          return context!.session.exclusive<Settled>(async (hold) => {
            // A sign-out in this instance while the read waited ends it, and the reload never takes in
            // another context's session over that sign-out.
            if (!context!.session.get())
              throw new (accounts().Accounts.SupersededError)()
            // The stored session can hold another context's later tokens, so the account applies to
            // those, never to this instance's earlier copy. The reads of the stored chain, and of the
            // stored session that holds a shared account, run beside it.
            const [, stored, saved] = await Promise.all([
              context!.session.reload(),
              context!.chain.stored().catch(() => undefined),
              options.shared
                ? context!.session.stored().catch(() => undefined)
                : undefined,
            ])
            // A sign-out can end the session after the reload, while the stored chain reads, so the
            // checks read the session that the instance holds now, with no await before the change.
            const latest = context!.session.get()
            if (!latest) throw new (accounts().Accounts.SupersededError)()
            if (addressOf(latest) || !accounts().Session.tempoId(latest))
              return { session: latest }
            // A switch during the read reads the account on its own chain.
            if (getInstance().chain.get() !== chainId)
              return { session: latest }
            if (
              accounts().Session.subject(latest) !==
                accounts().Session.subject(held) ||
              latest.accessKey?.keyAuthorization.keyId !==
                held.accessKey?.keyAuthorization.keyId
            )
              return { other: latest }
            const next = accounts().Session.from({ ...latest, account })
            // Another context, such as a tab, can select another chain in the store, which a later load
            // selects, so the account saves only beside a stored selection of the read's chain, as
            // `account.get` saves it. Otherwise only the instance holds the account, and no later write of
            // the session saves it, such as a refresh's.
            const local = stored !== chainId
            // Another instance's refresh can save new tokens without the account after the shared
            // read, so the store holds the account only if its record under the lock still has it.
            const kept =
              saved?.accessToken === latest.accessToken &&
              saved.account?.address === account.address
            await context!.session
              // The hold defers the `onSignIn` hooks until the lock releases, so a hook that takes it
              // never waits for itself.
              .change({
                hold,
                localAccount: local,
                locked: true,
                // The store holds an account that another instance saved beside the token.
                stored: local || kept,
                update: true,
              })
              .commit(next)
            return { session: next }
          })
        }
      }

      return {
        async connect(parameters = {}) {
          const { chainId, withCapabilities } = parameters
          await load()
          if (
            chainId !== undefined &&
            !config.chains.some((entry) => entry.id === chainId)
          )
            throw new ChainNotConfiguredError()
          // `restored` can create the instance, so the call records it first.
          const created = instance === undefined
          const previous =
            chainId === undefined
              ? undefined
              : await restored()
                  .catch(rethrowRejection)
                  .then(() => getInstance().chain.get())
          const target = chainId === previous ? undefined : chainId
          // Each call starts an attempt, so a failed earlier call never selects its chain again under
          // a later call. The attempt starts before the switch, so the switch ends no earlier call.
          actors().connects.send({
            chainId: target === undefined ? undefined : previous,
            target,
            type: 'connect.start',
          })
          const attempt = actors().connects.getSnapshot().context.attempt

          const address = await (async () => {
            if (target !== undefined)
              await getInstance().switchChain({ chainId: target })
            return connectInstance(parameters, { created })
          })().catch(async (error: unknown) => {
            // A connection that fails, such as at a closed dialog, keeps the earlier chain, also in
            // the store, unless another switch, a new session, or a later call happened during it.
            // A sign-in that set no session, such as a redirect that left the page, continues on
            // the selected chain, which holds its pending result.
            const earlier =
              error instanceof SignInIncompleteError
                ? undefined
                : accounts().Connector.machines.earlier(
                    actors().connects.getSnapshot(),
                    attempt,
                  )
            actors().connects.send({ attempt, type: 'connect.end' })
            // The rollback replaces only the call's chain, so a switch of the instance that was still
            // queued at the failure keeps its chain.
            if (earlier !== undefined)
              await getInstance()
                .switchChain({ chainId: earlier, from: target })
                .catch(() => undefined)
            throw error
          })
          actors().connects.send({ attempt, type: 'connect.end' })
          actors().disconnects.send({ type: 'connection.start' })
          // wagmi reads `change` only once `connect` returns, so a session that another tab saves
          // during the call, such as at an overlapping sign-in, connects in place of the call's own.
          const held = addressOf(context!.session.get()) ?? address
          return {
            accounts: withCapabilities
              ? [{ address: held, capabilities: {} }]
              : [held],
            chainId: getInstance().chain.get(),
          } as never
        },
        /**
         * Signs the user out with the instance's `signOut`.
         *
         * @throws {accounts().Accounts.RequestError} When the revocation receives no answer, with status 0, 429,
         *   or 5xx. wagmi then stays connected, so the app calls `disconnect` again.
         */
        async disconnect() {
          await load()
          const instance = getInstance()

          actors().disconnects.send({ type: 'signOut.start' })
          try {
            await instance.signOut()
          } catch (error) {
            // Without a session, wagmi keeps the ended session's account, so its next `disconnect`
            // revokes the refresh token. A session that a sign-in set during the sign-out stays.
            const held = context!.session.get()
            const stale = accounts().Connector.machines.stale(
              actors().disconnects.getSnapshot(),
            )
            actors().disconnects.send({
              type: held ? 'signOut.finish' : 'signOut.fail',
            })
            if (held && stale)
              actors().disconnects.send({ type: 'connection.start' })
            throw error
          }
          if (!context!.session.get()) {
            const ended = actors().disconnects.getSnapshot().matches('settled')
            actors().disconnects.send({ type: 'signOut.end' })
            if (!ended) emitDisconnect(config.emitter)
            return
          }
          // A sign-in that commits during the sign-out holds a new session, which stays connected.
          const stale = accounts().Connector.machines.stale(
            actors().disconnects.getSnapshot(),
          )
          actors().disconnects.send({ type: 'signOut.finish' })
          if (stale) actors().disconnects.send({ type: 'connection.start' })
        },
        async getAccounts() {
          await load()
          return getAccounts()
        },
        async getChainId() {
          await load()
          return getChainId()
        },
        async getClient(parameters = {}) {
          await load()
          return ownAccount(
            getInstance().viem({
              chainId: parameters.chainId ?? getInstance().chain.get(),
            }),
          )
        },
        async getInstance() {
          await load()
          return getInstance() as tempoId.Instance<plugins>
        },
        /**
         * Returns the {@link tempoId.Provider} of the chain of `chainId`. Without `chainId`, the
         * provider follows the instance's chain at each request, and emits `chainChanged` at each
         * switch. A provider of a named chain stays on it.
         *
         * @example
         * ```ts
         * import { toHex } from 'viem'
         *
         * const provider = await connector.getProvider()
         * const signature = await provider.request({
         *   method: 'personal_sign',
         *   params: [toHex('hi'), address],
         * })
         * ```
         */
        async getProvider(parameters = {}) {
          await load()
          return getProvider(parameters.chainId)
        },
        id: 'tempoId',
        async isAuthorized() {
          await load()
          const session = await saved({ renew: true })
          if (!session) return false
          return !foreign(session)
        },
        name: 'Tempo ID',
        onAccountsChanged,
        onChainChanged(chainId) {
          config.emitter.emit('change', { chainId: Number(chainId) })
        },
        onDisconnect,
        setup() {
          // In a browser, the instance preloads its sign-in as it is created. A server render creates
          // none, since it has no page origin for the client ID. wagmi does not await `setup`, so a
          // failed creation, such as for a duplicate plugin, throws again at the first call instead.
          if (typeof document === 'undefined') return Promise.resolve()
          return load()
            .then(() => {
              getInstance()
            })
            .catch(() => undefined)
        },
        /**
         * Selects the config's chain of `chainId` through the instance's `switchChain`, and returns
         * it. wagmi's `switchChain` calls it. The connector emits wagmi's `change` at each switch of
         * the instance's chain, also one through the instance itself, so wagmi follows it. On a
         * chain where the session holds no access key, the first transaction opens the dialog for
         * one.
         *
         * @throws {ChainNotConfiguredError} For a chain outside the config's `chains`.
         *
         * @example
         * ```ts
         * import { switchChain } from '@wagmi/core'
         * import { tempoModerato } from 'viem/tempo/chains'
         *
         * await switchChain(config, { chainId: tempoModerato.id })
         * ```
         */
        async switchChain(parameters) {
          await load()
          return switchChain(parameters.chainId)
        },
        type: 'tempoId',
      }
    },
  )
}
