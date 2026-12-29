# gigabridge contracts

yay!

## use it in another project
```shell
pnpm add @warptoad/gigabridge-contracts
```

solidity
```solidity
import {IGigaAdapter} from "@warptoad/gigabridge-contracts/contracts/adapters/interfaces/IGigaAdapter.sol";
import {IGigaRootReceiver} from "@warptoad/gigabridge-contracts/contracts/adapters/interfaces/IGigaRootReceiver.sol";
import {ISyncRootReceiver} from "@warptoad/gigabridge-contracts/contracts/adapters/interfaces/ISyncRootReceiver.sol";
```

js, abi and bytecode of every contract
```ts
import { GigaBridgeArtifact, L1AdapterArtifact, MockAdapterL1Artifact } from "@warptoad/gigabridge-contracts";
```

## the history tree
Every giga root and sync root goes in the history tree of GigaBridge as a leaf, and that tree is insert only. The leaf is
```
poseidon2(root, treeSize - 1, domain)
```
- `treeSize`: amount of leaves the giga/sync tree had at that root
- `domain`: `"GIGA_ROOT"` or `"SYNC_ROOT"` in UTF-8, so `0x474947415f524f4f54` or `0x53594e435f524f4f54`

`RootAddedToHistory` has all of those, and `historyTreeSize`: the size of the history tree with that leaf in it. So the leaf is at index `historyTreeSize - 1`.

A higher `historyTreeSize` = a newer root. `rootHistory(root)` gives it too, for the last time that root went in.

The same root can go in more than once. ex: the giga tree goes root A -> B -> A, that is 3 leaves. A sync root that is a giga root already does not go in.

## receive roots
A contract gets its roots from the adapter on its own chain: `pushGigaRoot` calls `receiveGigaRoot` (IGigaRootReceiver), `pushSyncRoot` calls `receiveSyncRoot` (ISyncRootReceiver). Both have the same args:
```solidity
function receiveGigaRoot(
    uint256 _gigaRoot,
    uint256 _treeSize,
    uint256 _historyTreeSize,       // of _gigaRoot. Higher = newer
    uint256 _latestHistoryRoot,     // the newest one the adapter knows, also when _gigaRoot is old
    uint256 _latestHistoryTreeSize  // of _latestHistoryRoot. Higher = newer
) external;
```
Anyone can push any root the adapter knows, in any order. So only replace the root you have when the new one has a higher size, and check that `msg.sender` is your adapter.

The adapter on an L2 emits `RootReceived` and `HistoryRootReceived` when something new arrives from L1. The history root comes along with every root that is sent.

## deployed at
GigaBridge has the same address on every chain it is deployed on.

sepolia: [0x00e04d3B6073b944fCa9aA8798d9Df59fDE0919A](https://sepolia.etherscan.io/address/0x00e04d3B6073b944fCa9aA8798d9Df59fDE0919A)

## install
The tests use the source of `../gigabridge-js`, so install both.
```shell
pnpm install;
cd ../gigabridge-js && pnpm install; cd ../gigabridge-contracts;
```
`pnpm install` can end with `ERR_PNPM_IGNORED_BUILDS`. That is fine, everything is installed.

## compile and test
```shell
pnpm hardhat compile;
pnpm hardhat test;
```

## deploy
All commands run from this folder (`packages/gigabridge-contracts`).

compile and create the create2 artifacts. Needs no network
```shell
pnpm hardhat compile;
pnpm hardhat gen-artifact-create2;
```

mine a salt (takes 15 to 20 min). Needed again after every change to `GigaBridge.sol`, even a comment: the bytecode changes, so the old salt gives another address
```shell
# for mainnet i would go for 4 leading zeros and suffix=0919A, so it truncates to 0x0000...0919A
pnpm hardhat mine-create2 --zeros 2 --match-case --suffix 0919A
# then put the new address in the artifact
pnpm hardhat gen-artifact-create2;
```

set the secrets once, they go in the hardhat keystore
```shell
pnpm hardhat keystore set SEPOLIA_RPC_URL;
pnpm hardhat keystore set SEPOLIA_PRIVATE_KEY;
pnpm hardhat keystore set ETHERSCAN_API_KEY;
```

deploy and verify. Both need `--network`, without it they run on a local chain where nothing is deployed
```shell
pnpm hardhat deploy-create2 --network sepolia;
pnpm hardhat verify-create2 --network sepolia;
```

## publish npm package
update version in `package.json`, then from this folder (not the repo root)
```shell
npm login;
pnpm hardhat compile;
pnpm hardhat gen-artifact-create2;
pnpm build;
npm publish --access public;
```
`../gigabridge-js` ships a copy of the GigaBridge abi, so publish that one too when the abi changed.

TODO here and in skinny-fat-imt-js, mare create2-salts.json do {[contractName]:{[address]:salt}}
