---
'@wagmi/core': patch
---

Fixed `disconnect` discarding connections that were added while `connector.disconnect()` was pending, which could leave `status` as `'disconnected'` while a wallet was connected.
