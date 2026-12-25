// The blocker of a leaf: a contract the adapter on L1 asks before a giga leaf goes to GigaBridge, see IGigaBlocker.
// true = the adapter reverts. No blocker (address(0)) = nothing is asked.
// 2 mock blockers: MockViewBlocker only reads, like the one Warptoad will use. MockStatefulBlocker keeps track of
// what it saw.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { Address, getAddress, Hash, Log, parseEventLogs, zeroAddress } from "viem";
import type { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

/** a giga leaf on its way from the L2 half to the L1 half */
type GigaLeafMessage = { gigaLeaf: bigint, gigaIndex: bigint, leafFreshness: bigint, l2BlockNumber: bigint, l2Sender: Address }

describe("the blocker of a leaf", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [deployer, relayer, owner, updater, stranger] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridge: GigaBridgeContractTestType;
    let l1Half: ContractReturnType<"MockAdapterL1">;
    let l2Half: ContractReturnType<"MockAdapterL2">;
    let l1Adapter: ContractReturnType<"L1Adapter">;
    let blocker: ContractReturnType<"MockViewBlocker">;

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
        blocker = await viem.deployContract("MockViewBlocker")
    })

    const receiptOf = async (hash: Hash) => await publicClient.waitForTransactionReceipt({ hash })
    const sameAddress = (actual: Address, expected: Address, message?: string) => assert.equal(getAddress(actual), getAddress(expected), message)

    /** registers a leaf at the L1 half, hands back its giga index and the `LeafRegistered` of the adapter */
    async function register(blockerAddress: Address, ownerAddress: Address = owner.account.address) {
        const { logs } = await receiptOf(await l1Half.write.register([ownerAddress, updater.account.address, blockerAddress]))
        // GigaBridge emits a LeafRegistered too, so only take the one of the adapter
        const adapterLogs = logs.filter((log: Log) => getAddress(log.address) === getAddress(l1Half.address))
        const registered = parseEventLogs({ abi: l1Half.abi, logs: adapterLogs, eventName: "LeafRegistered" })[0].args
        return { gigaIndex: registered.gigaIndex, registered }
    }

    /** `updateLeaf` on the L2 half, hands back the message it made for L1 */
    async function sendLeaf(gigaLeaf: bigint, gigaIndex: bigint, leafFreshness: bigint, from: ConnectedWalletClient = updater): Promise<GigaLeafMessage> {
        const { logs } = await receiptOf(await l2Half.write.updateLeaf([gigaLeaf, gigaIndex, leafFreshness], { account: from.account }))
        return parseEventLogs({ abi: l2Half.abi, logs, eventName: "GigaLeafToL1" })[0].args
    }

    /** the relayer plays the rollup: hands a message from the L2 half to the L1 half. Not awaited, so a test can expect a revert */
    function relayLeaf(message: GigaLeafMessage) {
        return l1Half.write.mockGigaLeafFromL2([message.gigaLeaf, message.gigaIndex, message.leafFreshness, message.l2BlockNumber, message.l2Sender], { account: relayer.account })
    }

    /** the value the giga tree has at `gigaIndex` */
    async function leafAt(gigaIndex: bigint) {
        return (await gigaBridge.read.getFatLeaves([await gigaBridge.read.gigaTreeId(), gigaIndex, gigaIndex + 1n]))[0]
    }

    describe("register", async function () {
        it("keeps the blocker of the leaf, and says it in LeafRegistered", async function () {
            const { gigaIndex, registered } = await register(blocker.address)
            sameAddress(await l1Half.read.blockers([gigaIndex]), blocker.address)
            sameAddress(registered.blocker, blocker.address)
            sameAddress(registered.owner, owner.account.address)
            sameAddress(registered.updater, updater.account.address)
        })

        it("address(0) is no blocker: every giga leaf of the updater goes in", async function () {
            const { gigaIndex, registered } = await register(zeroAddress)
            sameAddress(await l1Half.read.blockers([gigaIndex]), zeroAddress)
            sameAddress(registered.blocker, zeroAddress)
            await relayLeaf(await sendLeaf(111n, gigaIndex, 1n))
            assert.equal(await leafAt(gigaIndex), 111n)
        })
    })

    describe("a blocker that only reads", async function () {
        it("says false: the giga leaf goes in", async function () {
            const { gigaIndex } = await register(blocker.address)
            await relayLeaf(await sendLeaf(111n, gigaIndex, 1n))
            assert.equal(await leafAt(gigaIndex), 111n)
        })

        it("says true: the adapter reverts, nothing changed at GigaBridge", async function () {
            const { gigaIndex } = await register(blocker.address)
            await blocker.write.setBlocked([gigaIndex, true])
            const rootBefore = await gigaBridge.read.gigaRoot()
            await viem.assertions.revertWithCustomErrorWithArgs(relayLeaf(await sendLeaf(111n, gigaIndex, 1n)), l1Half, "Blocked", [gigaIndex, getAddress(blocker.address)])
            assert.equal(await leafAt(gigaIndex), 0n)
            assert.equal(await gigaBridge.read.gigaRoot(), rootBefore)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 0n)
            assert.equal(await gigaBridge.read.leafHistory([gigaIndex, 111n]), false)
        })

        it("a blocked message is not lost: it goes in when the blocker lets go", async function () {
            const { gigaIndex } = await register(blocker.address)
            const message = await sendLeaf(111n, gigaIndex, 1n)
            await blocker.write.setBlocked([gigaIndex, true])
            await viem.assertions.revertWithCustomError(relayLeaf(message), l1Half, "Blocked")
            await blocker.write.setBlocked([gigaIndex, false])
            await relayLeaf(message)
            assert.equal(await leafAt(gigaIndex), 111n)
        })

        it("one blocker for many leaves: it answers per giga index", async function () {
            const { gigaIndex: blockedIndex } = await register(blocker.address)
            const { gigaIndex: openIndex } = await register(blocker.address)
            await blocker.write.setBlocked([blockedIndex, true])
            await viem.assertions.revertWithCustomError(relayLeaf(await sendLeaf(111n, blockedIndex, 1n)), l1Half, "Blocked")
            await relayLeaf(await sendLeaf(222n, openIndex, 1n))
            assert.equal(await leafAt(openIndex), 222n)
        })

        it("a stale giga leaf is asked too: blocked, it does not get in leafHistory", async function () {
            const { gigaIndex } = await register(blocker.address)
            const first = await sendLeaf(111n, gigaIndex, 1n)
            await relayLeaf(await sendLeaf(222n, gigaIndex, 2n))
            await blocker.write.setBlocked([gigaIndex, true])
            await viem.assertions.revertWithCustomError(relayLeaf(first), l1Half, "Blocked")
            assert.equal(await gigaBridge.read.leafHistory([gigaIndex, 111n]), false)
        })

        it("a call to the blocker that fails also reverts the adapter", async function () {
            const { gigaIndex } = await register(blocker.address)
            await blocker.write.setBroken([true])
            await viem.assertions.revertWithCustomError(relayLeaf(await sendLeaf(111n, gigaIndex, 1n)), blocker, "Broken")
            assert.equal(await leafAt(gigaIndex), 0n)
        })

        it("a blocker that is not a contract reverts the adapter: nothing gets in", async function () {
            const { gigaIndex } = await register(stranger.account.address)
            await assert.rejects(relayLeaf(await sendLeaf(111n, gigaIndex, 1n)))
            assert.equal(await leafAt(gigaIndex), 0n)
        })

        it("a sender that is not the updater is refused before the blocker is asked", async function () {
            const { gigaIndex } = await register(blocker.address)
            await blocker.write.setBroken([true])
            await viem.assertions.revertWithCustomError(relayLeaf(await sendLeaf(666n, gigaIndex, 1n, stranger)), l1Half, "OnlyUpdater")
        })

        it("L1Adapter asks its blockers too, in the updateLeaf tx itself", async function () {
            const { logs } = await receiptOf(await l1Adapter.write.register([owner.account.address, updater.account.address, blocker.address]))
            const adapterLogs = logs.filter((log: Log) => getAddress(log.address) === getAddress(l1Adapter.address))
            const gigaIndex = parseEventLogs({ abi: l1Adapter.abi, logs: adapterLogs, eventName: "LeafRegistered" })[0].args.gigaIndex

            await l1Adapter.write.updateLeaf([111n, gigaIndex, 1n], { account: updater.account })
            await blocker.write.setBlocked([gigaIndex, true])
            await viem.assertions.revertWithCustomErrorWithArgs(l1Adapter.write.updateLeaf([222n, gigaIndex, 2n], { account: updater.account }), l1Adapter, "Blocked", [gigaIndex, getAddress(blocker.address)])
            assert.equal(await leafAt(gigaIndex), 111n)
        })
    })

    describe("setBlocker", async function () {
        it("only the owner", async function () {
            const { gigaIndex } = await register(zeroAddress)
            await viem.assertions.revertWithCustomError(l1Half.write.setBlocker([gigaIndex, blocker.address], { account: stranger.account }), l1Half, "OnlyOwner")
            await viem.assertions.revertWithCustomError(l1Half.write.setBlocker([gigaIndex, blocker.address], { account: updater.account }), l1Half, "OnlyOwner")
            const { logs } = await receiptOf(await l1Half.write.setBlocker([gigaIndex, blocker.address], { account: owner.account }))
            const blockerSet = parseEventLogs({ abi: l1Half.abi, logs, eventName: "BlockerSet" })[0].args
            assert.equal(blockerSet.gigaIndex, gigaIndex)
            sameAddress(blockerSet.blocker, blocker.address)
            sameAddress(await l1Half.read.blockers([gigaIndex]), blocker.address)
        })

        it("the owner gives a leaf a blocker, and takes it away again with address(0)", async function () {
            const { gigaIndex } = await register(zeroAddress)
            await blocker.write.setBlocked([gigaIndex, true])
            const message = await sendLeaf(111n, gigaIndex, 1n)

            await l1Half.write.setBlocker([gigaIndex, blocker.address], { account: owner.account })
            await viem.assertions.revertWithCustomError(relayLeaf(message), l1Half, "Blocked")

            await l1Half.write.setBlocker([gigaIndex, zeroAddress], { account: owner.account })
            await relayLeaf(message)
            assert.equal(await leafAt(gigaIndex), 111n)
        })

        it("a leaf with address(0) as owner keeps its blocker forever", async function () {
            const { gigaIndex } = await register(blocker.address, zeroAddress)
            await viem.assertions.revertWithCustomError(l1Half.write.setBlocker([gigaIndex, zeroAddress], { account: stranger.account }), l1Half, "OnlyOwner")
            await viem.assertions.revertWithCustomError(l1Half.write.setBlocker([gigaIndex, zeroAddress], { account: updater.account }), l1Half, "OnlyOwner")
            sameAddress(await l1Half.read.blockers([gigaIndex]), blocker.address)
        })
    })

    describe("a blocker that keeps track", async function () {
        let statefulBlocker: ContractReturnType<"MockStatefulBlocker">;
        let gigaIndex: bigint;
        beforeEach(async () => {
            statefulBlocker = await viem.deployContract("MockStatefulBlocker", [l1Half.address])
            gigaIndex = (await register(statefulBlocker.address)).gigaIndex
        })

        /** the relayer hands in a giga leaf with an l2BlockNumber of its choice. Not awaited, so a test can expect a revert */
        const relayWithBlockNumber = (gigaLeaf: bigint, leafFreshness: bigint, l2BlockNumber: bigint) =>
            l1Half.write.mockGigaLeafFromL2([gigaLeaf, gigaIndex, leafFreshness, l2BlockNumber, updater.account.address], { account: relayer.account })

        it("is asked once for every giga leaf, and can change its own state", async function () {
            await relayWithBlockNumber(111n, 1n, 70n)
            await relayWithBlockNumber(222n, 2n, 71n)
            assert.equal(await statefulBlocker.read.calls(), 2n)
            assert.equal(await statefulBlocker.read.seen([gigaIndex, 70n]), true)
            assert.equal(await leafAt(gigaIndex), 222n)
        })

        it("blocks on what it saw before: a second giga leaf from the same block of the L2", async function () {
            await relayWithBlockNumber(111n, 1n, 70n)
            await viem.assertions.revertWithCustomErrorWithArgs(relayWithBlockNumber(222n, 2n, 70n), l1Half, "Blocked", [gigaIndex, getAddress(statefulBlocker.address)])
            assert.equal(await leafAt(gigaIndex), 111n)
            // the revert of the adapter also undid what the blocker wrote in that call
            assert.equal(await statefulBlocker.read.calls(), 1n)
        })

        it("only listens to its adapter, anyone else could use up a block number", async function () {
            await viem.assertions.revertWithCustomError(statefulBlocker.write.isBlocked([gigaIndex, 111n, 1n, 70n], { account: stranger.account }), statefulBlocker, "OnlyAdapter")
            await relayWithBlockNumber(111n, 1n, 70n)
            assert.equal(await leafAt(gigaIndex), 111n)
        })
    })
})
