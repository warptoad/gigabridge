# gigabridge-js
A viem js library to talk to GigaBridge: read and sync the giga tree, sync trees and the history tree, register and update leaves.

```shell
pnpm add @warptoad/gigabridge-js
```

## use it
```ts
import { GigaBridge } from "@warptoad/gigabridge-js";

// the address is in the readme of the repo. The wallet is only needed to write
const gigaBridge = new GigaBridge(publicClient, walletClient, gigaBridgeAddress);
await gigaBridge.init();
```
It needs a GigaBridge with a history tree, so `@warptoad/gigabridge-contracts` 0.0.5 or newer.

There are 3 trees: `gigaBridge.gigaTree`, `gigaBridge.syncTree` and `gigaBridge.historyTree`. All of them have:
- `cache`: the newest tree this instance synced to, it changes with every sync
- `pinned`: stays at the root you pinned with `pinRoot(root)` or `pinTx(txHash)`. Until you pin something it follows `cache`
- `lastSync` and `id`

`gigaTree` and `syncTree` also have `write`. `historyTree` does not: GigaBridge fills it by itself.
```ts
const { index } = await gigaBridge.gigaTree.write.insertLeaf(value, owner, updater);
await gigaBridge.gigaTree.write.updateLeaf(newValue, index, leafFreshness);

const { txHash } = await gigaBridge.syncTree.write.createNew([value], [index]);
await gigaBridge.syncTree.pinned.pinTx(txHash);
```

### prove an old root with the history tree
Every giga root and sync root is a leaf in the history tree. So on an L2 that only has a newer history root, you can still prove an old giga root.
```ts
import { poseidon2Hash } from "@zkpassport/poseidon2";
import { stringToHex } from "viem";

// writes do not sync the history tree. pinRoot does, and gives you the tree the L2 knows
const historyRoot = await adapterOnL2.read.historyRoot();
await gigaBridge.historyTree.pinned.pinRoot(historyRoot);

// gigaBridgeContract is the viem contract of GigaBridge on L1
const [rootType, treeSize, historyTreeSize] = await gigaBridgeContract.read.rootHistory([gigaRoot]);
const proof = gigaBridge.historyTree.pinned.generateProof(Number(historyTreeSize) - 1);
// proof.leaf === poseidon2Hash([gigaRoot, treeSize - 1n, BigInt(stringToHex("GIGA_ROOT"))]), "SYNC_ROOT" for a sync root
// proof.root === historyRoot
```
`rootHistory` has the last time a root went in. When that was after the history root of the L2, look for an older `RootAddedToHistory` event of that root.
For the newest tree on L1 use `await gigaBridge.historyTree.cache.sync()`.

## publish npm package
The build copies the GigaBridge abi from `../gigabridge-contracts/artifacts`, so compile the contracts first.

update version in `package.json`, then from this folder (`packages/gigabridge-js`, not the repo root)
```shell
npm login;
cd ../gigabridge-contracts && pnpm hardhat compile; cd ../gigabridge-js;
pnpm install;
pnpm build;
npm publish --access public;
```
