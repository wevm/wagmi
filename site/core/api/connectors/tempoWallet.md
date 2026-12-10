---
title: tempoWallet
---

<script setup>
import PackageMetadata from '../../../components/PackageMetadata.vue'
import packageJson from '../../../../packages/connectors/package.json'

const packageName = '@wagmi/core'
const connectorsPackageName = '@wagmi/connectors'
// The peer range joins several ranges with `||`, so install the first one.
const connectorDependencyVersion = packageJson.peerDependencies['accounts'].split(' || ')[0]
</script>

<!-- @include: @shared/connectors/tempoWallet.md -->
