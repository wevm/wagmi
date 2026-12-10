---
"@wagmi/connectors": patch
"@wagmi/core": patch
"wagmi": patch
---

Deprecated the `tempoWallet`, `webAuthn`, and `dangerous_secp256k1` connectors and the Tempo `wallet` actions and hooks, which work only with `accounts@0`. Use the `tempoId` connector from `accounts/wagmi` instead. See the [migration guide](https://accounts.tempo.xyz/docs/guides/migration#wagmi). Widened the `accounts` peer range to `~0.18 || ~0.19 || ~0.20 || ~0.21`.
