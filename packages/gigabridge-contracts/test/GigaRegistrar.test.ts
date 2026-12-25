// GigaRegistrar: registers a leaf for one address at every adapter in 1 tx, then messages that address its giga
// index on every chain. Here the adapters are L1Adapter (adapter id 0) and the L1 half of a mocked L2 (adapter id 1).
// Every registration in this file is the one Warptoad would do: owner address(0) and no blocker. Other configs are
// in GigaRegistrarConfig.test.ts
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { Address, decodeAbiParameters, encodeAbiParameters, getAddress, Hash, Hex, keccak256, parseEventLogs, zeroAddress } from "viem";
import type { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

const L1_ADAPTER_ID = 0n
const L2_ADAPTER_ID = 1n

describe("GigaRegistrar", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [deployer, relayer, stranger] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridge: GigaBridgeContractTestType;
    let l1Adapter: ContractReturnType<"L1Adapter">;
    let l1Half: ContractReturnType<"MockAdapterL1">;
    let l2Half: ContractReturnType<"MockAdapterL2">;
    let registrar: ContractReturnType<"GigaRegistrar">;
    /** plays a contract with the same address on every chain, ex Warptoad. It is the updater that gets registered */
    let receiver: ContractReturnType<"MockReceiver">;

    beforeEach(async () => {
        const fatImt = await viem.deployContract(FatImtContractName)
        const skinnyImt = await viem.deployContract(SkinnyImtContractName)
        const skinnyImtStorage = await viem.deployContract(SkinnyImtStorageContractName)
        const fatImtRead = await viem.deployContract(FatImtReadContractName)
        const skinnyImtRead = await viem.deployContract(SkinnyImtReadContractName)
        gigaBridge = await viem.deployContract(GigaBridgeContractName, [], {
            libraries: {
                [FatImtReadContractName]: fatImtRead.address,
                [SkinnyImtReadContractName]: skinnyImtRead.address,
                [FatImtContractName]: fatImt.address,
                [SkinnyImtContractName]: skinnyImt.address,
                [SkinnyImtStorageContractName]: skinnyImtStorage.address
            }
        });
        l1Adapter = await viem.deployContract("L1Adapter", [gigaBridge.address])
        l1Half = await viem.deployContract("MockAdapterL1", [gigaBridge.address, deployer.account.address, relayer.account.address])
        l2Half = await viem.deployContract("MockAdapterL2", [deployer.account.address, relayer.account.address])
        await l1Half.write.initialize([l2Half.address])
        await l2Half.write.initialize([l1Half.address])
        registrar = await viem.deployContract("GigaRegistrar", [[l1Adapter.address, l1Half.address]])
        receiver = await viem.deployContract("MockReceiver")
        // someone else got a leaf first, so the giga indexes below do not start at 0
        await l1Half.write.register([stranger.account.address, stranger.account.address, zeroAddress])
    })

    const receiptOf = async (hash: Hash) => await publicClient.waitForTransactionReceipt({ hash })
    const sameAddress = (actual: Address, expected: Address, message?: string) => assert.equal(getAddress(actual), getAddress(expected), message)
    /** a giga index message is abi.encode(gigaIndex, configHash) */
    const gigaIndexIn = (data: Hex) => decodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }], data)[0]
    /** keccak256(abi.encode(owner, updater, blocker)) of the registration in this file */
    const configHash = () => keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "address" }], [zeroAddress, receiver.address, zeroAddress]))

    describe("constructor", async function () {
        it("keeps the adapters in the order they were given", async function () {
            assert.equal(await registrar.read.adaptersLength(), 2n)
            sameAddress(await registrar.read.adapters([L1_ADAPTER_ID]), l1Adapter.address)
            sameAddress(await registrar.read.adapters([L2_ADAPTER_ID]), l1Half.address)
        })

        it("refuses no adapters, and the same adapter twice", async function () {
            await assert.rejects(viem.deployContract("GigaRegistrar", [[]]), /NoAdapters/)
            await assert.rejects(viem.deployContract("GigaRegistrar", [[l1Adapter.address, l1Half.address, l1Adapter.address]]), /DuplicateAdapter/)
        })
    })

    describe("register", async function () {
        it("gives the updater one leaf at every adapter, right next to each other", async function () {
            const { logs } = await receiptOf(await registrar.write.register([zeroAddress, receiver.address, zeroAddress], { account: stranger.account }))
            const registered = parseEventLogs({ abi: registrar.abi, logs, eventName: "Registered" })[0].args

            sameAddress(registered.updater, receiver.address)
            assert.deepEqual([registered.firstGigaIndex, registered.lastGigaIndex], [1n, 2n])
            assert.equal(await registrar.read.gigaIndexOf([configHash(), L1_ADAPTER_ID]), 1n)
            assert.equal(await registrar.read.gigaIndexOf([configHash(), L2_ADAPTER_ID]), 2n)
            sameAddress(await l1Adapter.read.updaters([1n]), receiver.address)
            sameAddress(await l1Half.read.updaters([2n]), receiver.address)
        })

        it("address(0) is the owner of those leaves, so nobody can change their updater", async function () {
            await registrar.write.register([zeroAddress, receiver.address, zeroAddress])
            sameAddress(await l1Adapter.read.owners([1n]), zeroAddress)
            sameAddress(await l1Half.read.owners([2n]), zeroAddress)
            await viem.assertions.revertWithCustomError(l1Adapter.write.setUpdater([1n, stranger.account.address, 0n], { account: stranger.account }), l1Adapter, "OnlyOwner")
            await viem.assertions.revertWithCustomError(l1Half.write.transferOwner([2n, stranger.account.address], { account: deployer.account }), l1Half, "OnlyOwner")
        })

        it("only once per config", async function () {
            await registrar.write.register([zeroAddress, receiver.address, zeroAddress])
            await viem.assertions.revertWithCustomErrorWithArgs(registrar.write.register([zeroAddress, receiver.address, zeroAddress]), registrar, "AlreadyRegistered", [configHash()])
        })

        it("gigaIndexOf refuses a config that is not registered and an adapter that does not exist", async function () {
            await viem.assertions.revertWithCustomError(registrar.read.gigaIndexOf([configHash(), L1_ADAPTER_ID]), registrar, "NotRegistered")
            await registrar.write.register([zeroAddress, receiver.address, zeroAddress])
            await viem.assertions.revertWithCustomErrorWithArgs(registrar.read.gigaIndexOf([configHash(), 2n]), registrar, "UnknownAdapter", [2n])
        })
    })

    describe("sendGigaIndexes", async function () {
        beforeEach(async () => {
            await registrar.write.register([zeroAddress, receiver.address, zeroAddress])
        })

        it("on L1 the updater gets its giga index in the same tx, from the registrar", async function () {
            await registrar.write.sendGigaIndexes([zeroAddress, receiver.address, zeroAddress, [L1_ADAPTER_ID], [0n]], { account: stranger.account })
            sameAddress(await receiver.read.l1Sender(), registrar.address)
            sameAddress(await receiver.read.messageAdapter(), l1Adapter.address)
            assert.equal(gigaIndexIn(await receiver.read.data()), 1n)
        })

        it("to the L2 it is a message with the giga index of that chain, and the fee goes to its adapter", async function () {
            const { logs } = await receiptOf(await registrar.write.sendGigaIndexes([zeroAddress, receiver.address, zeroAddress, [L2_ADAPTER_ID], [1000n]], { value: 1000n }))
            const message = parseEventLogs({ abi: l1Half.abi, logs, eventName: "MessageToL2" })[0].args
            sameAddress(message.l1Sender, registrar.address)
            sameAddress(message.target, receiver.address)
            assert.equal(gigaIndexIn(message.data), 2n)
            assert.equal(await publicClient.getBalance({ address: l1Half.address }), 1000n)
            assert.equal(await publicClient.getBalance({ address: registrar.address }), 0n)

            // the relayer plays the rollup, the same contract plays the receiver on the L2
            await l2Half.write.mockMessageFromL1([message.l1Sender, message.target, message.data], { account: relayer.account })
            sameAddress(await receiver.read.messageAdapter(), l2Half.address)
            assert.equal(gigaIndexIn(await receiver.read.data()), 2n)
        })

        it("every adapter in 1 tx, and again for only one of them", async function () {
            const { logs } = await receiptOf(await registrar.write.sendGigaIndexes([zeroAddress, receiver.address, zeroAddress, [L1_ADAPTER_ID, L2_ADAPTER_ID], [0n, 5n]], { value: 5n }))
            assert.equal(gigaIndexIn(await receiver.read.data()), 1n)
            assert.equal(gigaIndexIn(parseEventLogs({ abi: l1Half.abi, logs, eventName: "MessageToL2" })[0].args.data), 2n)

            // ex: the fee for the L2 was too low and that message is stuck
            const again = await receiptOf(await registrar.write.sendGigaIndexes([zeroAddress, receiver.address, zeroAddress, [L2_ADAPTER_ID], [9n]], { value: 9n }))
            assert.equal(gigaIndexIn(parseEventLogs({ abi: l1Half.abi, logs: again.logs, eventName: "MessageToL2" })[0].args.data), 2n)
        })

        it("refuses an address that is not registered and an adapter that does not exist", async function () {
            await viem.assertions.revertWithCustomError(registrar.write.sendGigaIndexes([zeroAddress, stranger.account.address, zeroAddress, [L1_ADAPTER_ID], [0n]]), registrar, "NotRegistered")
            await viem.assertions.revertWithCustomError(registrar.write.sendGigaIndexes([zeroAddress, receiver.address, zeroAddress, [2n], [0n]]), registrar, "UnknownAdapter")
        })

        it("refuses fees that are not exactly msg.value, so nothing gets stuck in the registrar", async function () {
            await viem.assertions.revertWithCustomErrorWithArgs(registrar.write.sendGigaIndexes([zeroAddress, receiver.address, zeroAddress, [L2_ADAPTER_ID], [5n]], { value: 6n }), registrar, "WrongFeeTotal", [5n, 6n])
            await viem.assertions.revertWithCustomErrorWithArgs(registrar.write.sendGigaIndexes([zeroAddress, receiver.address, zeroAddress, [L1_ADAPTER_ID, L2_ADAPTER_ID], [0n]]), registrar, "LengthMismatch", [2n, 1n])
        })

        it("L1Adapter wants no fee", async function () {
            await viem.assertions.revertWithCustomError(registrar.write.sendGigaIndexes([zeroAddress, receiver.address, zeroAddress, [L1_ADAPTER_ID], [1n]], { value: 1n }), l1Adapter, "NoFeeOnL1")
        })
    })
});
