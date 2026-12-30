<script setup>
import packageJson from '../../../packages/core/package.json'

const accountsVersion = packageJson.peerDependencies['accounts']
</script>

# Connectors

`tempoId` is a connector whose wallet is a Tempo ID instance from [`accounts`](https://accounts.tempo.xyz). It signs users in with Tempo ID and signs transactions with an access key. Import it from `wagmi/tempo`, `wagmi/connectors`, `@wagmi/core/tempo`, or `@wagmi/connectors`. `accounts` is an optional peer dependency. The connector adapts the controller of `TempoId.create` from `accounts/tempo-id`, which it loads at its first use. Import the errors it throws, such as `SignInRequiredError`, from `accounts/tempo-id`.

## Install

::: code-group
```bash-vue [pnpm]
pnpm add accounts@{{accountsVersion}}
```

```bash-vue [npm]
npm install accounts@{{accountsVersion}}
```

```bash-vue [yarn]
yarn add accounts@{{accountsVersion}}
```

```bash-vue [bun]
bun add accounts@{{accountsVersion}}
```
:::

## Usage

```ts [wagmi.config.ts]
import { createConfig, http } from 'wagmi'
import { tempo } from 'wagmi/chains'
import { tempoId } from 'wagmi/tempo' // [!code focus]

export const config = createConfig({
  chains: [tempo],
  connectors: [
    tempoId({ // [!code focus]
      accessKey: { // [!code focus]
        expiry: '1d', // [!code focus]
        limits: [{ limit: '100', token: 'ousd' }], // [!code focus]
      }, // [!code focus]
    }), // [!code focus]
  ],
  transports: {
    [tempo.id]: http(),
  },
})
```

See the [`accounts` docs](https://accounts.tempo.xyz/docs/guides/wagmi) for the connector's parameters.

### Existing Instance

Pass `instance` to connect a Tempo ID instance that the rest of the app shares. The instance holds the `viem` plugin.

```ts [wagmi.config.ts]
import { Accounts } from 'accounts'
import { viem } from 'accounts/plugins'
import { createConfig, http } from 'wagmi'
import { tempo } from 'wagmi/chains'
import { tempoId } from 'wagmi/tempo'

export const accounts = Accounts.create({ plugins: [viem()] }) // [!code focus]

export const config = createConfig({
  chains: [tempo],
  connectors: [tempoId({ instance: accounts })], // [!code focus]
  transports: {
    [tempo.id]: http(),
  },
})
```

## Migrate from `tempoWallet`

`tempoId` replaces the `tempoWallet`, `webAuthn`, and `dangerous_secp256k1` connectors, which worked only with `accounts@0`. The `token` and `dex` Actions and Hooks replace `Actions.wallet` and `Hooks.wallet`. See the [migration guide](https://accounts.tempo.xyz/docs/guides/migration#wagmi).
