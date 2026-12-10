# Connectors

Supported Tempo connectors are thin Wagmi wrappers around the root `accounts` package.

::: warning Deprecated
These connectors work only with `accounts@0`. Use the `tempoId` connector from `accounts/wagmi` (`accounts@1`) instead. See the [migration guide](https://accounts.tempo.xyz/docs/guides/migration#wagmi).
:::

- [**`tempoWallet`**](/tempo/connectors/tempoWallet) Connector for the Tempo Wallet dialog
- [**`webAuthn`**](/tempo/connectors/webAuthn) Connector for a WebAuthn EOA
- [**`dangerous_secp256k1`**](/tempo/connectors/dangerous_secp256k1) Connector for a secp256k1 (private key) EOA
