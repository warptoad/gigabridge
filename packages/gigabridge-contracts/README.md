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
```

js, abi and bytecode of every contract
```ts
import { GigaBridgeArtifact, L1AdapterArtifact, MockAdapterL1Artifact } from "@warptoad/gigabridge-contracts";
```

## deployed at
GigaBridge has the same address on every chain it is deployed on.

sepolia: [0x00AaF8B578E2A02D6EA0Ada754b5B5A78470919A](https://sepolia.etherscan.io/address/0x00AaF8B578E2A02D6EA0Ada754b5B5A78470919A)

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
