---
"@wagmi/connectors": minor
"@wagmi/core": minor
"wagmi": minor
---

**Breaking (`wagmi/tempo`):** Removed the `tempoWallet`, `webAuthn`, and `dangerous_secp256k1` connectors and `Actions.wallet`/`Hooks.wallet`, and bumped the `accounts` peer dependency from `~0.18` to `^1`. Added the `tempoId` connector to `@wagmi/core/tempo`, re-exported from `wagmi/tempo`, `@wagmi/connectors`, and `wagmi/connectors`. It adapts the `TempoId.create` controller of `accounts/tempo-id`, which needs `accounts@1` with that entry (and viem 2.58.8 or later) installed, and loads it with a dynamic import at its first use. Pass `instance` to connect an existing `Accounts.create` instance. Use `tempoId` in place of the removed connectors, `Actions.token.transferSync` in place of `Actions.wallet.transfer`, and `Actions.dex.sellSync` or `Actions.dex.buySync` in place of `Actions.wallet.swap`. See the [migration guide](https://accounts.tempo.xyz/docs/guides/migration#wagmi).
