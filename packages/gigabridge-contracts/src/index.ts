// this exports the contract names, viem contract types and artifacts of gigabridge and its adapters

import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";
export const GigaBridgeContractName = "GigaBridge"
export const FatImtContractName = "FatIMTPoseidon2WriteStorage"
export const SkinnyImtContractName = "SkinnyIMTPoseidon2WriteEvent"
export const SkinnyImtStorageContractName = "SkinnyIMTPoseidon2WriteStorage"
export const FatImtReadContractName = "FatIMTPoseidon2Read"
export const SkinnyImtReadContractName = "SkinnyIMTPoseidon2Read"
export type GigaBridgeContractTestType = ContractReturnType<typeof GigaBridgeContractName>

export { default as GigaBridgeArtifact } from "../artifacts/contracts/gigabridge/GigaBridge.sol/GigaBridge.json" with {type: "json"}
export { default as IGigaBridgeArtifact } from "../artifacts/contracts/gigabridge/interfaces/IGigaBridge.sol/IGigaBridge.json" with {type: "json"}
//export { IGigaBridge$Type } from "../artifacts/contracts/gigabridge/interfaces/IGigaBridge.sol/artifacts.js"
export { default as Poseidon2HuffWithInterfaceArtifact } from "../artifacts/contracts/imt-poseidon2/Poseidon2HuffWithInterface.sol/Poseidon2HuffWithInterface.json" with {type: "json"}

// adapters
export const L1AdapterContractName = "L1Adapter"
export const GigaRegistrarContractName = "GigaRegistrar"
export type L1AdapterContractTestType = ContractReturnType<typeof L1AdapterContractName>
export type GigaRegistrarContractTestType = ContractReturnType<typeof GigaRegistrarContractName>

export { default as L1AdapterArtifact } from "../artifacts/contracts/adapters/L1Adapter.sol/L1Adapter.json" with {type: "json"}
export { default as GigaRegistrarArtifact } from "../artifacts/contracts/adapters/GigaRegistrar.sol/GigaRegistrar.json" with {type: "json"}
// AdapterCoreL1 and AdapterCoreL2 are abstract: no bytecode, but a rollup adapter that inherits them has this abi
export { default as AdapterCoreL1Artifact } from "../artifacts/contracts/adapters/AdapterCoreL1.sol/AdapterCoreL1.json" with {type: "json"}
export { default as AdapterCoreL2Artifact } from "../artifacts/contracts/adapters/AdapterCoreL2.sol/AdapterCoreL2.json" with {type: "json"}

// adapter interfaces, for their abi
export { default as IGigaAdapterArtifact } from "../artifacts/contracts/adapters/interfaces/IGigaAdapter.sol/IGigaAdapter.json" with {type: "json"}
export { default as IGigaAdapterL1Artifact } from "../artifacts/contracts/adapters/interfaces/IGigaAdapterL1.sol/IGigaAdapterL1.json" with {type: "json"}
export { default as IGigaRootReceiverArtifact } from "../artifacts/contracts/adapters/interfaces/IGigaRootReceiver.sol/IGigaRootReceiver.json" with {type: "json"}
export { default as ISyncRootReceiverArtifact } from "../artifacts/contracts/adapters/interfaces/ISyncRootReceiver.sol/ISyncRootReceiver.json" with {type: "json"}
export { default as IMessageReceiverArtifact } from "../artifacts/contracts/adapters/interfaces/IMessageReceiver.sol/IMessageReceiver.json" with {type: "json"}
export { default as IGigaBlockerArtifact } from "../artifacts/contracts/adapters/interfaces/IGigaBlocker.sol/IGigaBlocker.json" with {type: "json"}

// mocks, test only: an adapter without a rollup (a relayer account hands the messages over), receivers and blockers
export const MockAdapterL1ContractName = "MockAdapterL1"
export const MockAdapterL2ContractName = "MockAdapterL2"
export const MockReceiverContractName = "MockReceiver"
export const MockGigaRootOnlyReceiverContractName = "MockGigaRootOnlyReceiver"
export const MockViewBlockerContractName = "MockViewBlocker"
export const MockStatefulBlockerContractName = "MockStatefulBlocker"
export type MockAdapterL1ContractTestType = ContractReturnType<typeof MockAdapterL1ContractName>
export type MockAdapterL2ContractTestType = ContractReturnType<typeof MockAdapterL2ContractName>
export type MockReceiverContractTestType = ContractReturnType<typeof MockReceiverContractName>
export type MockGigaRootOnlyReceiverContractTestType = ContractReturnType<typeof MockGigaRootOnlyReceiverContractName>
export type MockViewBlockerContractTestType = ContractReturnType<typeof MockViewBlockerContractName>
export type MockStatefulBlockerContractTestType = ContractReturnType<typeof MockStatefulBlockerContractName>

export { default as MockAdapterL1Artifact } from "../artifacts/contracts/mocks/MockAdapterL1.sol/MockAdapterL1.json" with {type: "json"}
export { default as MockAdapterL2Artifact } from "../artifacts/contracts/mocks/MockAdapterL2.sol/MockAdapterL2.json" with {type: "json"}
export { default as MockReceiverArtifact } from "../artifacts/contracts/mocks/MockReceiver.sol/MockReceiver.json" with {type: "json"}
export { default as MockGigaRootOnlyReceiverArtifact } from "../artifacts/contracts/mocks/MockGigaRootOnlyReceiver.sol/MockGigaRootOnlyReceiver.json" with {type: "json"}
export { default as MockViewBlockerArtifact } from "../artifacts/contracts/mocks/MockViewBlocker.sol/MockViewBlocker.json" with {type: "json"}
export { default as MockStatefulBlockerArtifact } from "../artifacts/contracts/mocks/MockStatefulBlocker.sol/MockStatefulBlocker.json" with {type: "json"}
