// 2 things that travel with a giga leaf, and who picks them:
//   - leafFreshness: the updater picks it, GigaBridge uses it to find a stale leaf. The owner of a leaf sets it again
//     when it sets another updater
//   - l2BlockNumber: the adapter on the chain of the updater picks it. Nothing checks it, the L1 side only emits it
//     in `NewGigaLeaf` as a hint for an sdk
// hardhat mines one block per tx, so a message is always relayed in a later block than it was sent in.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { Address, getAddress, Hash, Log, parseEventLogs, zeroAddress } from "viem";
import type { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

/** a giga leaf on its way from the L2 half to the L1 half */
type GigaLeafMessage = { gigaLeaf: bigint, gigaIndex: bigint, leafFreshness: bigint, l2BlockNumber: bigint, l2Sender: Address }

const NOT_OWNER = "msg.sender is not the owner this _gigaIndex"

describe("leafFreshness and the block number of the L2", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [deployer, relayer, owner, updater, newUpdater, stranger] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridge: GigaBridgeContractTestType;
    let l1Half: ContractReturnType<"MockAdapterL1">;
    let l2Half: ContractReturnType<"MockAdapterL2">;
    let l1Adapter: ContractReturnType<"L1Adapter">;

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
        l1Half = await viem.deployContract("MockAdapterL1", [gigaBridge.address, deployer.account.address, relayer.account.address])
        l2Half = await viem.deployContract("MockAdapterL2", [deployer.account.address, relayer.account.address])
        await l1Half.write.initialize([l2Half.address])
        await l2Half.write.initialize([l1Half.address])
        l1Adapter = await viem.deployContract("L1Adapter", [gigaBridge.address])
    })

    const receiptOf = async (hash: Hash) => await publicClient.waitForTransactionReceipt({ hash })
    const sameAddress = (actual: Address, expected: Address, message?: string) => assert.equal(getAddress(actual), getAddress(expected), message)

    /** the gigaIndex in the `LeafRegistered` of `adapterAddress`. GigaBridge emits a LeafRegistered too */
    function registeredIndex(logs: Log[], adapterAddress: Address) {
        const adapterLogs = logs.filter((log: Log) => getAddress(log.address) === getAddress(adapterAddress))
        return parseEventLogs({ abi: l1Half.abi, logs: adapterLogs, eventName: "LeafRegistered" })[0].args.gigaIndex
    }

    /** registers a leaf at the L1 half and hands back its giga index */
    async function registerAtL1Half() {
        const { logs } = await receiptOf(await l1Half.write.register([owner.account.address, updater.account.address, zeroAddress]))
        return registeredIndex(logs, l1Half.address)
    }

    /** registers a leaf at L1Adapter and hands back its giga index */
    async function registerAtL1Adapter() {
        const { logs } = await receiptOf(await l1Adapter.write.register([owner.account.address, updater.account.address, zeroAddress]))
        return registeredIndex(logs, l1Adapter.address)
    }

    /** `updateLeaf` on the L2 half. Hands back the message it made for L1, and the block it was sent in */
    async function sendLeaf(gigaLeaf: bigint, gigaIndex: bigint, leafFreshness: bigint, from: ConnectedWalletClient = updater) {
        const { logs, blockNumber } = await receiptOf(await l2Half.write.updateLeaf([gigaLeaf, gigaIndex, leafFreshness], { account: from.account }))
        const message: GigaLeafMessage = parseEventLogs({ abi: l2Half.abi, logs, eventName: "GigaLeafToL1" })[0].args
        return { message, blockNumber }
    }

    /** the relayer plays the rollup: hands a message from the L2 half to the L1 half. Hands back the `NewGigaLeaf` events of that tx */
    async function relayLeaf(message: GigaLeafMessage) {
        const { logs, blockNumber } = await receiptOf(await l1Half.write.mockGigaLeafFromL2([message.gigaLeaf, message.gigaIndex, message.leafFreshness, message.l2BlockNumber, message.l2Sender], { account: relayer.account }))
        const newGigaLeafs = parseEventLogs({ abi: l1Half.abi, logs, eventName: "NewGigaLeaf" }).map((event) => event.args)
        return { newGigaLeafs, blockNumber }
    }

    /** the value the giga tree has at `gigaIndex` */
    async function leafAt(gigaIndex: bigint) {
        return (await gigaBridge.read.getFatLeaves([await gigaBridge.read.gigaTreeId(), gigaIndex, gigaIndex + 1n]))[0]
    }

    describe("the block number, on the adapter of an L2", async function () {
        it("the L2 half puts the block of the call in the message, next to the leafFreshness of the caller", async function () {
            const gigaIndex = await registerAtL1Half()
            const { message, blockNumber } = await sendLeaf(111n, gigaIndex, 5n)
            assert.equal(message.l2BlockNumber, blockNumber)
            assert.equal(message.leafFreshness, 5n)
        })

        it("the L1 half emits NewGigaLeaf with the block of the L2, not the block the message arrived in", async function () {
            await registerAtL1Half(); const gigaIndex = await registerAtL1Half()
            const sent = await sendLeaf(111n, gigaIndex, 5n)
            const relayed = await relayLeaf(sent.message)
            assert.deepEqual(relayed.newGigaLeafs, [{ gigaIndex, gigaLeaf: 111n, leafFreshness: 5n, l2BlockNumber: sent.blockNumber }])
            assert.notEqual(relayed.blockNumber, sent.blockNumber)
        })

        it("a stale giga leaf is emitted too, a sync tree can use it", async function () {
            const gigaIndex = await registerAtL1Half()
            const first = await sendLeaf(111n, gigaIndex, 1n)
            const second = await sendLeaf(222n, gigaIndex, 2n)
            await relayLeaf(second.message)
            const { newGigaLeafs } = await relayLeaf(first.message)
            assert.deepEqual(newGigaLeafs, [{ gigaIndex, gigaLeaf: 111n, leafFreshness: 1n, l2BlockNumber: first.blockNumber }])
            assert.equal(await leafAt(gigaIndex), 222n)
            assert.equal(await gigaBridge.read.leafHistory([gigaIndex, 111n]), true)
        })

        it("the block number decides nothing: only leafFreshness says which giga leaf is newer", async function () {
            const gigaIndex = await registerAtL1Half()
            // sent in a later block, but the updater says it is older
            const first = await sendLeaf(111n, gigaIndex, 9n)
            const second = await sendLeaf(222n, gigaIndex, 3n)
            assert.ok(second.message.l2BlockNumber > first.message.l2BlockNumber)
            await relayLeaf(first.message)
            await relayLeaf(second.message)
            assert.equal(await leafAt(gigaIndex), 111n)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 9n)
        })

        it("a giga leaf from someone who is not the updater is not emitted", async function () {
            const gigaIndex = await registerAtL1Half()
            const { message } = await sendLeaf(666n, gigaIndex, 1n, stranger)
            await viem.assertions.revertWithCustomError(l1Half.write.mockGigaLeafFromL2([message.gigaLeaf, message.gigaIndex, message.leafFreshness, message.l2BlockNumber, message.l2Sender], { account: relayer.account }), l1Half, "OnlyUpdater")
        })
    })

    describe("the block number, on L1Adapter", async function () {
        it("NewGigaLeaf holds the block of the updateLeaf tx itself", async function () {
            const gigaIndex = await registerAtL1Adapter()
            const { logs, blockNumber } = await receiptOf(await l1Adapter.write.updateLeaf([111n, gigaIndex, 5n], { account: updater.account }))
            const newGigaLeafs = parseEventLogs({ abi: l1Adapter.abi, logs, eventName: "NewGigaLeaf" }).map((event) => event.args)
            assert.deepEqual(newGigaLeafs, [{ gigaIndex, gigaLeaf: 111n, leafFreshness: 5n, l2BlockNumber: blockNumber }])
        })
    })

    describe("setUpdaterOfLeafIndex on GigaBridge sets the leafFreshness", async function () {
        let gigaIndex: bigint;
        beforeEach(async () => {
            // straight at GigaBridge: owner and updater are accounts
            await gigaBridge.write.registerNewLeaf([1n, owner.account.address, updater.account.address])
            gigaIndex = 0n
            await gigaBridge.write.updateLeaf([500n, gigaIndex, 500n], { account: updater.account })
        })

        it("0 for an updater that starts over: its first update goes in, it would have been stale", async function () {
            await gigaBridge.write.setUpdaterOfLeafIndex([gigaIndex, newUpdater.account.address, 0n], { account: owner.account })
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 0n)
            assert.equal(await leafAt(gigaIndex), 500n, "the value of the leaf changed")

            await gigaBridge.write.updateLeaf([1001n, gigaIndex, 1n], { account: newUpdater.account })
            assert.equal(await leafAt(gigaIndex), 1001n)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 1n)
        })

        it("left at the old number, the first updates of an updater that starts over are stale", async function () {
            await gigaBridge.write.setUpdaterOfLeafIndex([gigaIndex, newUpdater.account.address, 500n], { account: owner.account })
            await gigaBridge.write.updateLeaf([1001n, gigaIndex, 1n], { account: newUpdater.account })
            assert.equal(await leafAt(gigaIndex), 500n)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 500n)
        })

        it("it can also go up, ex the new updater counts in block numbers", async function () {
            await gigaBridge.write.setUpdaterOfLeafIndex([gigaIndex, newUpdater.account.address, 9000n], { account: owner.account })
            await gigaBridge.write.updateLeaf([1001n, gigaIndex, 8999n], { account: newUpdater.account }) // stale
            assert.equal(await leafAt(gigaIndex), 500n)
            await gigaBridge.write.updateLeaf([1002n, gigaIndex, 9000n], { account: newUpdater.account })
            assert.equal(await leafAt(gigaIndex), 1002n)
        })

        it("the same updater again with another leafFreshness: only the leafFreshness changes", async function () {
            await gigaBridge.write.setUpdaterOfLeafIndex([gigaIndex, updater.account.address, 0n], { account: owner.account })
            sameAddress(await gigaBridge.read.indexPerUpdater([gigaIndex]), updater.account.address)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 0n)
        })

        it("only the owner, the updater can not lower its own leafFreshness", async function () {
            await viem.assertions.revertWith(gigaBridge.write.setUpdaterOfLeafIndex([gigaIndex, updater.account.address, 0n], { account: updater.account }), NOT_OWNER)
            await viem.assertions.revertWith(gigaBridge.write.setUpdaterOfLeafIndex([gigaIndex, stranger.account.address, 0n], { account: stranger.account }), NOT_OWNER)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 500n)
        })
    })

    describe("setUpdater on an adapter sets the leafFreshness at GigaBridge", async function () {
        it("the L1 half: the new updater starts at the number the owner gave", async function () {
            const gigaIndex = await registerAtL1Half()
            await relayLeaf((await sendLeaf(500n, gigaIndex, 500n)).message)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 500n)

            const { logs } = await receiptOf(await l1Half.write.setUpdater([gigaIndex, newUpdater.account.address, 0n], { account: owner.account }))
            const [updaterSet] = parseEventLogs({ abi: l1Half.abi, logs, eventName: "UpdaterSet" })
            assert.deepEqual({ ...updaterSet.args, updater: getAddress(updaterSet.args.updater) }, { gigaIndex, updater: getAddress(newUpdater.account.address), leafFreshness: 0n })
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 0n)
            assert.equal(await leafAt(gigaIndex), 500n, "the value of the leaf changed")
            // at GigaBridge nothing else moved: the adapter is still owner and updater
            sameAddress(await gigaBridge.read.indexPerUpdater([gigaIndex]), l1Half.address)
            sameAddress(await gigaBridge.read.indexPerOwner([gigaIndex]), l1Half.address)

            await relayLeaf((await sendLeaf(1001n, gigaIndex, 1n, newUpdater)).message)
            assert.equal(await leafAt(gigaIndex), 1001n)
        })

        it("L1Adapter: the same", async function () {
            const gigaIndex = await registerAtL1Adapter()
            await l1Adapter.write.updateLeaf([500n, gigaIndex, 500n], { account: updater.account })
            await l1Adapter.write.setUpdater([gigaIndex, newUpdater.account.address, 0n], { account: owner.account })
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 0n)
            sameAddress(await gigaBridge.read.indexPerUpdater([gigaIndex]), l1Adapter.address)

            await l1Adapter.write.updateLeaf([1001n, gigaIndex, 1n], { account: newUpdater.account })
            assert.equal(await leafAt(gigaIndex), 1001n)
        })

        it("a call that is not from the owner leaves the leafFreshness alone", async function () {
            const gigaIndex = await registerAtL1Half()
            await relayLeaf((await sendLeaf(500n, gigaIndex, 500n)).message)
            await viem.assertions.revertWithCustomError(l1Half.write.setUpdater([gigaIndex, updater.account.address, 0n], { account: updater.account }), l1Half, "OnlyOwner")
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 500n)
        })
    })
})
