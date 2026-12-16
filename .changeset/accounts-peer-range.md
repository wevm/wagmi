---
'@wagmi/core': patch
'@wagmi/connectors': patch
---

Widened the optional `accounts` peer to `~0.18 || ^1` so installs that pair `accounts` 1.x with `@wagmi/core` resolve. The Tempo connectors still need `accounts@~0.18` and throw a clear error on 1.x.
