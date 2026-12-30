---
"wagmi": patch
"@wagmi/vue": patch
"@wagmi/solid": patch
---

Fixed `watch` in `useBlockNumber` and `useBlock`: a `watch` object without `enabled` now watches in React, and leaving `watch` unset no longer watches in Vue and Solid.
