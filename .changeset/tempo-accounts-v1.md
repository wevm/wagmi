---
"@wagmi/connectors": minor
"@wagmi/core": minor
"wagmi": minor
---

**Breaking (`wagmi/tempo`):** Removed the `tempoWallet`, `webAuthn`, and `dangerous_secp256k1` connectors and `Actions.wallet`/`Hooks.wallet`, and bumped the `accounts` peer dependency from `~0.18` to `^1`. `wagmi/tempo` and `@wagmi/core/tempo` now re-export the `tempoId` connector from `accounts/wagmi`, so they need `accounts@1` (and viem 2.58.8 or later) installed. Use `tempoId` in place of the removed connectors, `Actions.token.transferSync` in place of `Actions.wallet.transfer`, and `Actions.dex.sellSync` or `Actions.dex.buySync` in place of `Actions.wallet.swap`. See the [migration guide](https://accounts.tempo.xyz/docs/guides/migration#wagmi).
