// this exports viem contract types and artifacts from aztec, and renames them

import { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";
export const GigaBridgeContractName = "GigaBridge"
export const FatImtContractName = "FatIMTPoseidon2WriteStorage"
export const SkinnyImtContractName = "SkinnyIMTPoseidon2WriteEvent"
export const FatImtReadContractName = "FatIMTPoseidon2Read"
export const SkinnyImtReadContractName = "SkinnyIMTPoseidon2Read"
export type GigaBridgeContractTestType = ContractReturnType<typeof GigaBridgeContractName>

export { default as GigaBridgeArtifact } from "../artifacts/contracts/gigabridge/GigaBridge.sol/GigaBridge.json" with {type: "json"}
//export { IGigaBridge$Type } from "../artifacts/contracts/gigabridge/interfaces/IGigaBridge.sol/artifacts.js"
export { default as Poseidon2HuffWithInterfaceArtifact } from "../artifacts/contracts/imt-poseidon2/Poseidon2HuffWithInterface.sol/Poseidon2HuffWithInterface.json" with {type: "json"}