// GigaRegistrar with any owner, updater and blocker. A registration is known by its config hash:
// keccak256(abi.encode(owner, updater, blocker)). That hash goes in the message next to the giga index, so the
// receiver can check that its leaf was registered with the config it expects.
// The adapters are L1Adapter (adapter id 0) and the L1 half of a mocked L2 (adapter id 1).
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { Address, decodeAbiParameters, encodeAbiParameters, getAddress, Hash, Hex, keccak256, parseEventLogs, zeroAddress } from "viem";
import type { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

const L1_ADAPTER_ID = 0n
const L2_ADAPTER_ID = 1n

describe("GigaRegistrar configs", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [deployer, relayer, owner, updater, stranger] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridge: GigaBridgeContractTestType;
    let l1Adapter: ContractReturnType<"L1Adapter">;
    let l1Half: ContractReturnType<"MockAdapterL1">;
    let l2Half: ContractReturnType<"MockAdapterL2">;
    let registrar: ContractReturnType<"GigaRegistrar">;
    /** plays a contract with the same address on every chain, ex Warptoad. It is the updater that gets registered */
    let receiver: ContractReturnType<"MockReceiver">;
    let blocker: ContractReturnType<"MockViewBlocker">;
    let wrongBlocker: ContractReturnType<"MockViewBlocker">;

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
        blocker = await viem.deployContract("MockViewBlocker")
        wrongBlocker = await viem.deployContract("MockViewBlocker")
    })

    const receiptOf = async (hash: Hash) => await publicClient.waitForTransactionReceipt({ hash })
    const sameAddress = (actual: Address, expected: Address, message?: string) => assert.equal(getAddress(actual), getAddress(expected), message)
    /** keccak256(abi.encode(owner, updater, blocker)), what a receiver like Warptoad computes in its constructor */
    const configHashOf = (ownerAddress: Address, updaterAddress: Address, blockerAddress: Address) =>
        keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "address" }], [ownerAddress, updaterAddress, blockerAddress]))
    /** a giga index message is abi.encode(gigaIndex, configHash) */
    const messageIn = (data: Hex) => { const [gigaIndex, configHash] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }], data); return { gigaIndex, configHash } }

    /** `register` at the registrar, hands back its `Registered` event */
    async function register(ownerAddress: Address, updaterAddress: Address, blockerAddress: Address) {
        const { logs } = await receiptOf(await registrar.write.register([ownerAddress, updaterAddress, blockerAddress], { account: stranger.account }))
        return parseEventLogs({ abi: registrar.abi, logs, eventName: "Registered" })[0].args
    }

    /** the value the giga tree has at `gigaIndex` */
    async function leafAt(gigaIndex: bigint) {
        return (await gigaBridge.read.getFatLeaves([await gigaBridge.read.gigaTreeId(), gigaIndex, gigaIndex + 1n]))[0]
    }

    describe("register", async function () {
        it("configHashOf is keccak256(abi.encode(owner, updater, blocker))", async function () {
            assert.equal(await registrar.read.configHashOf([owner.account.address, receiver.address, blocker.address]), configHashOf(owner.account.address, receiver.address, blocker.address))
            assert.notEqual(configHashOf(owner.account.address, receiver.address, blocker.address), configHashOf(zeroAddress, receiver.address, blocker.address))
        })

        it("every leaf gets the owner, updater and blocker that were given", async function () {
            const registered = await register(owner.account.address, receiver.address, blocker.address)
            assert.equal(registered.configHash, configHashOf(owner.account.address, receiver.address, blocker.address))
            sameAddress(registered.owner, owner.account.address)
            sameAddress(registered.updater, receiver.address)
            sameAddress(registered.blocker, blocker.address)
            assert.deepEqual([registered.firstGigaIndex, registered.lastGigaIndex], [0n, 1n])

            for (const [adapter, gigaIndex] of [[l1Adapter, 0n], [l1Half, 1n]] as const) {
                sameAddress(await adapter.read.owners([gigaIndex]), owner.account.address)
                sameAddress(await adapter.read.updaters([gigaIndex]), receiver.address)
                sameAddress(await adapter.read.blockers([gigaIndex]), blocker.address)
            }
        })

        it("an owner that is not address(0) owns the leaves at the adapters, the registrar does not", async function () {
            await register(owner.account.address, receiver.address, zeroAddress)
            await l1Half.write.setBlocker([1n, blocker.address], { account: owner.account })
            sameAddress(await l1Half.read.blockers([1n]), blocker.address)
            await l1Adapter.write.setUpdater([0n, stranger.account.address, 0n], { account: owner.account })
            sameAddress(await l1Adapter.read.updaters([0n]), stranger.account.address)
        })

        it("the same updater with another blocker is another config: it gets its own leaves", async function () {
            // ex: someone registers Warptoad with a wrong blocker before the real registration
            const wrong = await register(zeroAddress, receiver.address, wrongBlocker.address)
            const right = await register(zeroAddress, receiver.address, blocker.address)
            assert.notEqual(wrong.configHash, right.configHash)
            assert.deepEqual([wrong.firstGigaIndex, wrong.lastGigaIndex], [0n, 1n])
            assert.deepEqual([right.firstGigaIndex, right.lastGigaIndex], [2n, 3n])
            assert.equal(await registrar.read.gigaIndexOf([wrong.configHash, L2_ADAPTER_ID]), 1n)
            assert.equal(await registrar.read.gigaIndexOf([right.configHash, L2_ADAPTER_ID]), 3n)
            sameAddress(await l1Half.read.blockers([1n]), wrongBlocker.address)
            sameAddress(await l1Half.read.blockers([3n]), blocker.address)
        })

        it("the same updater and blocker with another owner is another config too", async function () {
            const withOwner = await register(owner.account.address, receiver.address, blocker.address)
            const withoutOwner = await register(zeroAddress, receiver.address, blocker.address)
            assert.notEqual(withOwner.configHash, withoutOwner.configHash)
            assert.deepEqual([withoutOwner.firstGigaIndex, withoutOwner.lastGigaIndex], [2n, 3n])
        })

        it("the same config only once", async function () {
            const { configHash } = await register(owner.account.address, receiver.address, blocker.address)
            await viem.assertions.revertWithCustomErrorWithArgs(registrar.write.register([owner.account.address, receiver.address, blocker.address]), registrar, "AlreadyRegistered", [configHash])
        })
    })

    describe("sendGigaIndexes", async function () {
        it("the message holds the giga index and the config hash, on L1 and to the L2", async function () {
            const { configHash } = await register(zeroAddress, receiver.address, blocker.address)
            const { logs } = await receiptOf(await registrar.write.sendGigaIndexes([zeroAddress, receiver.address, blocker.address, [L1_ADAPTER_ID, L2_ADAPTER_ID], [0n, 0n]]))
            assert.deepEqual(messageIn(await receiver.read.data()), { gigaIndex: 0n, configHash })
            const toL2 = parseEventLogs({ abi: l1Half.abi, logs, eventName: "MessageToL2" })[0].args
            sameAddress(toL2.target, receiver.address)
            assert.deepEqual(messageIn(toL2.data), { gigaIndex: 1n, configHash })
        })

        it("a receiver can tell the wrong registration from the right one by the hash", async function () {
            await register(zeroAddress, receiver.address, wrongBlocker.address)
            await register(zeroAddress, receiver.address, blocker.address)
            // what the receiver keeps from its constructor, ex Warptoad
            const expectedHash = configHashOf(zeroAddress, receiver.address, blocker.address)

            await registrar.write.sendGigaIndexes([zeroAddress, receiver.address, wrongBlocker.address, [L1_ADAPTER_ID], [0n]])
            const wrongMessage = messageIn(await receiver.read.data())
            assert.notEqual(wrongMessage.configHash, expectedHash)

            await registrar.write.sendGigaIndexes([zeroAddress, receiver.address, blocker.address, [L1_ADAPTER_ID], [0n]])
            assert.deepEqual(messageIn(await receiver.read.data()), { gigaIndex: 2n, configHash: expectedHash })
        })

        it("refuses a config that was not registered, also when only the blocker or owner differs", async function () {
            await register(zeroAddress, receiver.address, blocker.address)
            await viem.assertions.revertWithCustomErrorWithArgs(registrar.write.sendGigaIndexes([zeroAddress, receiver.address, wrongBlocker.address, [L1_ADAPTER_ID], [0n]]), registrar, "NotRegistered", [configHashOf(zeroAddress, receiver.address, wrongBlocker.address)])
            await viem.assertions.revertWithCustomError(registrar.write.sendGigaIndexes([owner.account.address, receiver.address, blocker.address, [L1_ADAPTER_ID], [0n]]), registrar, "NotRegistered")
            await viem.assertions.revertWithCustomError(registrar.write.sendGigaIndexes([zeroAddress, stranger.account.address, blocker.address, [L1_ADAPTER_ID], [0n]]), registrar, "NotRegistered")
        })
    })

    describe("the blocker of a registration", async function () {
        it("is asked at every adapter, and can answer per giga index", async function () {
            // an account as updater, so it can send giga leaves in this test
            const registered = await register(zeroAddress, updater.account.address, blocker.address)
            const l1Index = registered.firstGigaIndex
            const l2Index = registered.lastGigaIndex
            await blocker.write.setBlocked([l2Index, true])

            await l1Adapter.write.updateLeaf([111n, l1Index, 1n], { account: updater.account })
            assert.equal(await leafAt(l1Index), 111n)

            const { logs } = await receiptOf(await l2Half.write.updateLeaf([222n, l2Index, 1n], { account: updater.account }))
            const message = parseEventLogs({ abi: l2Half.abi, logs, eventName: "GigaLeafToL1" })[0].args
            await viem.assertions.revertWithCustomErrorWithArgs(
                l1Half.write.mockGigaLeafFromL2([message.gigaLeaf, message.gigaIndex, message.leafFreshness, message.l2BlockNumber, message.l2Sender], { account: relayer.account }),
                l1Half, "Blocked", [l2Index, getAddress(blocker.address)]
            )
            assert.equal(await leafAt(l2Index), 0n)
        })

        it("with address(0) as owner nobody can take the blocker away", async function () {
            const { lastGigaIndex } = await register(zeroAddress, updater.account.address, blocker.address)
            await viem.assertions.revertWithCustomError(l1Half.write.setBlocker([lastGigaIndex, zeroAddress], { account: stranger.account }), l1Half, "OnlyOwner")
            await viem.assertions.revertWithCustomError(l1Half.write.setBlocker([lastGigaIndex, zeroAddress], { account: updater.account }), l1Half, "OnlyOwner")
            sameAddress(await l1Half.read.blockers([lastGigaIndex]), blocker.address)
        })
    })
})
