# gigabridge
Zk-first cross chain state.
Gigabridge is a smart-contract that allows contracts from L2's to permissionlesly share a merkle tree on L1

## the 3 trees
- **giga tree**: every contract has its own leaf in here, and updates it. Its root is a giga root
- **sync tree**: made by anyone, out of leaves the giga tree has or had. It is reset in the same tx, only its root (a sync root) is kept
- **history tree**: insert only, every giga root and sync root is a leaf in here. So with only the newest history root, an L2 can check any older root. Its size tells which root is newer

## packages
- [gigabridge-contracts](packages/gigabridge-contracts): GigaBridge, the adapters to reach it from an L2, and how to deploy them. npm: `@warptoad/gigabridge-contracts`
- [gigabridge-js](packages/gigabridge-js): viem js library to read and update the trees. npm: `@warptoad/gigabridge-js`

Each package has its own `pnpm install`, run commands from the package folder, not from here.

## deployed at
sepolia:       [0x00e04d3B6073b944fCa9aA8798d9Df59fDE0919A](https://sepolia.etherscan.io/address/0x00e04d3B6073b944fCa9aA8798d9Df59fDE0919A)

the libraries GigaBridge links, same address on every chain:
- FatIMTPoseidon2Read: `0x000000FF3329863F1Eb55773aDEF018637913709`
- FatIMTPoseidon2WriteStorage: `0x000000F35EFB6F537d3663CF263c04f467f48c73`
- SkinnyIMTPoseidon2Read: `0x000000A3a94867DD396753dEFABF989246211329`
- SkinnyIMTPoseidon2WriteEvent: `0x000000D74387530f88b9Cf1A23CDf16fdDC01bf6`
- SkinnyIMTPoseidon2WriteStorage: `0x00000066C760D24272a9E8A424EF7233A0F0da83`
