import type { HardhatUserConfig } from "hardhat/config";
import hardhatToolboxViemPlugin from "@nomicfoundation/hardhat-toolbox-viem";
import { configVariable } from "hardhat/config";
import hardhatIgnitionViem from "@nomicfoundation/hardhat-ignition-viem";

// ".ts" and not ".js" on purpose: the Solidity extension of vscode loads this file with plain node, which runs
// typescript by itself but does not find "./x.js" when the file is "./x.ts". With ".js" here the extension can not
// load the project: no autocomplete, and go to definition lands on the wrong line.
// `rewriteRelativeImportExtensions` in tsconfig.json turns them into ".js" again in dist
import deployCreate2Task from "./tasks/deployCreate2.ts";
import genArtifactCreate2Task from "./tasks/genArtifactCreate2.ts";
import mineCreate2Task from "./tasks/mineCreate2.ts";
import verifyCreate2Task from "./tasks/verifyCreate2.ts";

const config: HardhatUserConfig = {
  tasks: [mineCreate2Task, genArtifactCreate2Task, deployCreate2Task, verifyCreate2Task],
  plugins: [
    hardhatToolboxViemPlugin,
    hardhatIgnitionViem,
  ],
  solidity: {
    profiles: {
      default: {
        version: "0.8.28",
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
          // do these remappings do anything? Hardhat seems to only use remappings.txt
          remappings: [],
        },

      },
      production: {
        version: "0.8.28",
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
          // do these remappings do anything? Hardhat seems to only use remappings.txt
          remappings: [],
        },
      },
    },
    npmFilesToBuild: [
      "poseidon2-evm/src/bn254/yul/Poseidon2Yul.sol",
      // these are `public` libraries, so they get deployed separately and linked into GigaBridge
      "@warptoad/fat-imt.sol/poseidon2/FatIMTPoseidon2WriteStorage.sol",
      "@warptoad/skinny-imt.sol/poseidon2/SkinnyIMTPoseidon2WriteEvent.sol",
      "@warptoad/skinny-imt.sol/poseidon2/SkinnyIMTPoseidon2WriteStorage.sol",
      "@warptoad/fat-imt.sol/poseidon2/FatIMTPoseidon2Read.sol",
      "@warptoad/skinny-imt.sol/poseidon2/SkinnyIMTPoseidon2Read.sol"
    ],
  },
  networks: {
    hardhatMainnet: {
      type: "edr-simulated",
      chainType: "l1",
    },
    hardhatOp: {
      type: "edr-simulated",
      chainType: "op",
    },
    sepolia: {
      type: "http",
      chainType: "l1",
      url: configVariable("SEPOLIA_RPC_URL"),
      accounts: [configVariable("SEPOLIA_PRIVATE_KEY")],
    },
  },
  // Points hardhat-verify at the keystore entry, so both `pnpm hardhat verify` and
  // `pnpm hardhat verify-create2` read the same key. Without this the default is an empty string.
  //   pnpm hardhat keystore set ETHERSCAN_API_KEY
  verify: {
    etherscan: {
      apiKey: configVariable("ETHERSCAN_API_KEY"),
    },
  },
  paths: {
    sources: [
      "./contracts",
    ]
  },
};

export default config;
