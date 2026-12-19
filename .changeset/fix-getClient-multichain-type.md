---
"@wagmi/core": patch
---

Keep the client returned by `getClient` compatible with viem actions when its config includes multiple chains, while preserving the client-or-undefined return type for a generic `Config`.
