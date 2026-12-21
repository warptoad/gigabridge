# gigabridge
Zk-first cross chain state.
Gigabridge is a smart-contract that allows contracts from L2's to permissionlesly share a merkle tree on L1

## packages
- [gigabridge-contracts](packages/gigabridge-contracts): GigaBridge, the adapters to reach it from an L2, and how to deploy them. npm: `@warptoad/gigabridge-contracts`
- [gigabridge-js](packages/gigabridge-js): viem js library to read and update the trees. npm: `@warptoad/gigabridge-js`

Each package has its own `pnpm install`, run commands from the package folder, not from here.

## deployed at
sepolia:       [0x00AaF8B578E2A02D6EA0Ada754b5B5A78470919A](https://sepolia.etherscan.io/address/0x00AaF8B578E2A02D6EA0Ada754b5B5A78470919A)

the libraries GigaBridge links, same address on every chain:
- FatIMTPoseidon2Read: `0x000000FF3329863F1Eb55773aDEF018637913709`
- FatIMTPoseidon2WriteStorage: `0x000000F35EFB6F537d3663CF263c04f467f48c73`
- SkinnyIMTPoseidon2Read: `0x000000A3a94867DD396753dEFABF989246211329`
- SkinnyIMTPoseidon2WriteEvent: `0x000000D74387530f88b9Cf1A23CDf16fdDC01bf6`
