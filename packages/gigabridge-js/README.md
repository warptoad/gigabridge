# gigabridge-js
A viem js library to talk to GigaBridge: read and sync the giga tree and sync trees, register and update leaves.

```shell
pnpm add @warptoad/gigabridge-js
```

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
