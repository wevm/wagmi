---
"@wagmi/core": patch
---

Fixed `reconnect` leaving connections restored from storage in state when a wallet connects or a `connect` call is rejected during a reconnect attempt that finds no wallets.
