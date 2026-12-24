---
'@wagmi/cli': patch
---

Fixed `foundry` and `hardhat` plugins in `--watch` mode. Foundry changes were ignored, and Hardhat's excluded artifacts stopped the process.
