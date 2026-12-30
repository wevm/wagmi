---
"@wagmi/connectors": patch
---

Fixed `walletConnect` connector ignoring chain, account and disconnect events after a connection not started by `connect` (e.g. `provider.authenticate`).
