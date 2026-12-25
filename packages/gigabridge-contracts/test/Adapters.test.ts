// The adapter of an L2: AdapterCoreL1 on L1 and AdapterCoreL2 on the L2, against the real GigaBridge.
// There is no rollup here: MockAdapterL1 and MockAdapterL2 turn every crosschain message into an event, and
// `relayer` hands it to the other half by hand. So one chain plays both L1 and the L2.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { Address, encodeFunctionData, getAddress, Hash, Log, parseEventLogs, zeroAddress } from "viem";
import type { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

/** IGigaBridge.RootType. `rootHistory` is a mapping, so a root that was never seen reads as NOT_A_ROOT. */
const RootType = { NOT_A_ROOT: 0, GIGA_ROOT: 1, SYNC_ROOT: 2 } as const

/** a giga leaf on its way from the L2 half to the L1 half */
type GigaLeafMessage = { gigaLeaf: bigint, gigaIndex: bigint, leafFreshness: bigint, l2BlockNumber: bigint, l2Sender: Address }
/** a root on its way from the L1 half to the L2 half. The history root is left out in messages made by hand here, see HistoryRootBridge.test.ts for those */
type RootMessage = { root: bigint, rootType: number, treeSize: bigint, historyTreeSize: bigint, messageHistoryRoot?: bigint, messageHistoryTreeSize?: bigint }

describe("adapter of an L2", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [deployer, relayer, owner, updater, stranger] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridge: GigaBridgeContractTestType;
    let l1Half: ContractReturnType<"MockAdapterL1">;
    let l2Half: ContractReturnType<"MockAdapterL2">;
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
        // deployer is the initializer of both halves: each half needs the address of the other one
        l1Half = await viem.deployContract("MockAdapterL1", [gigaBridge.address, deployer.account.address, relayer.account.address])
        l2Half = await viem.deployContract("MockAdapterL2", [deployer.account.address, relayer.account.address])
        await l1Half.write.initialize([l2Half.address])
        await l2Half.write.initialize([l1Half.address])
        receiver = await viem.deployContract("MockReceiver")
    })

    const receiptOf = async (hash: Hash) => await publicClient.waitForTransactionReceipt({ hash })
    const sameAddress = (actual: Address, expected: Address, message?: string) => assert.equal(getAddress(actual), getAddress(expected), message)

    /** registers a leaf at the L1 half and hands back its giga index */
    async function register(updaterAddress: Address = updater.account.address) {
        const { logs } = await receiptOf(await l1Half.write.register([owner.account.address, updaterAddress, zeroAddress]))
        // GigaBridge emits a LeafRegistered too, so only take the one of the adapter
        const adapterLogs = logs.filter((log: Log) => getAddress(log.address) === getAddress(l1Half.address))
        return parseEventLogs({ abi: l1Half.abi, logs: adapterLogs, eventName: "LeafRegistered" })[0].args.gigaIndex
    }

    /** `updateLeaf` on the L2 half, hands back the message it made for L1 */
    async function sendLeaf(gigaLeaf: bigint, gigaIndex: bigint, leafFreshness: bigint, from: ConnectedWalletClient = updater): Promise<GigaLeafMessage> {
        const { logs } = await receiptOf(await l2Half.write.updateLeaf([gigaLeaf, gigaIndex, leafFreshness], { account: from.account }))
        return parseEventLogs({ abi: l2Half.abi, logs, eventName: "GigaLeafToL1" })[0].args
    }

    /** the relayer plays the rollup: hands a message from the L2 half to the L1 half */
    async function relayLeaf(message: GigaLeafMessage) {
        return await receiptOf(await l1Half.write.mockGigaLeafFromL2([message.gigaLeaf, message.gigaIndex, message.leafFreshness, message.l2BlockNumber, message.l2Sender], { account: relayer.account }))
    }

    /** the message a `sendGigaRoot` or `sendRoot` tx made for the L2 */
    async function rootMessageOf(hash: Hash): Promise<RootMessage> {
        const { logs } = await receiptOf(hash)
        return parseEventLogs({ abi: l1Half.abi, logs, eventName: "RootToL2" })[0].args
    }

    /** the relayer plays the rollup: hands a message from the L1 half to the L2 half */
    async function relayRoot(message: RootMessage) {
        return await receiptOf(await l2Half.write.mockRootFromL1([message.root, message.rootType, message.treeSize, message.historyTreeSize, message.messageHistoryRoot ?? 0n, message.messageHistoryTreeSize ?? 0n], { account: relayer.account }))
    }

    /** the value the giga tree has at `gigaIndex` */
    async function leafAt(gigaIndex: bigint) {
        return (await gigaBridge.read.getFatLeaves([await gigaBridge.read.gigaTreeId(), gigaIndex, gigaIndex + 1n]))[0]
    }

    /** 4 leaves with values 10..13, then a sync tree of only leaf 1 and 3: a root the giga tree never had */
    async function makeSyncRoot() {
        for (let i = 0n; i < 4n; i++) await relayLeaf(await sendLeaf(10n + i, await register(), 1n))
        const { logs } = await receiptOf(await gigaBridge.write.createNewSyncTree([[11n, 13n], [1n, 3n]]))
        // the history tree emits a NewRoot too. The last one of the sync tree is its reset, that one has size 0
        const syncTreeId = await gigaBridge.read.syncTreeId()
        const syncRoot = parseEventLogs({ abi: gigaBridge.abi, logs, eventName: "NewRoot" }).filter((event) => event.args.treeId === syncTreeId && event.args.size !== 0n).at(-1)!.args.root
        assert.deepEqual((await gigaBridge.read.rootHistory([syncRoot])).slice(0, 2), [RootType.SYNC_ROOT, 4n])
        return syncRoot
    }

    describe("initialize", async function () {
        it("only the initializer, and only once", async function () {
            const freshL1 = await viem.deployContract("MockAdapterL1", [gigaBridge.address, deployer.account.address, relayer.account.address])
            const freshL2 = await viem.deployContract("MockAdapterL2", [deployer.account.address, relayer.account.address])
            await viem.assertions.revertWithCustomError(freshL1.write.initialize([freshL2.address], { account: stranger.account }), freshL1, "OnlyInitializer")
            await viem.assertions.revertWithCustomError(freshL2.write.initialize([freshL1.address], { account: stranger.account }), freshL2, "OnlyInitializer")
            await freshL1.write.initialize([freshL2.address])
            await freshL2.write.initialize([freshL1.address])
            sameAddress(await freshL1.read.l2Adapter(), freshL2.address)
            sameAddress(await freshL2.read.l1Adapter(), freshL1.address)
            await viem.assertions.revertWithCustomError(freshL1.write.initialize([stranger.account.address]), freshL1, "AlreadyInitialized")
            await viem.assertions.revertWithCustomError(freshL2.write.initialize([stranger.account.address]), freshL2, "AlreadyInitialized")
        })

        it("nothing is sent or received before it", async function () {
            const freshL1 = await viem.deployContract("MockAdapterL1", [gigaBridge.address, deployer.account.address, relayer.account.address])
            const freshL2 = await viem.deployContract("MockAdapterL2", [deployer.account.address, relayer.account.address])
            await viem.assertions.revertWithCustomError(freshL1.write.sendGigaRoot(), freshL1, "NotInitialized")
            await viem.assertions.revertWithCustomError(freshL1.write.sendRoot([1n]), freshL1, "NotInitialized")
            await viem.assertions.revertWithCustomError(freshL1.write.sendMessage([receiver.address, "0x1234"]), freshL1, "NotInitialized")
            await viem.assertions.revertWithCustomError(freshL1.write.mockGigaLeafFromL2([1n, 0n, 1n, 1n, updater.account.address], { account: relayer.account }), freshL1, "NotInitialized")
            await viem.assertions.revertWithCustomError(freshL2.write.updateLeaf([1n, 0n, 1n]), freshL2, "NotInitialized")
            await viem.assertions.revertWithCustomError(freshL2.write.mockRootFromL1([1n, RootType.GIGA_ROOT, 1n, 2n, 3n, 4n], { account: relayer.account }), freshL2, "NotInitialized")
            await viem.assertions.revertWithCustomError(freshL2.write.mockMessageFromL1([stranger.account.address, receiver.address, "0x1234"], { account: relayer.account }), freshL2, "NotInitialized")
        })
    })

    describe("leaves on the L1 half", async function () {
        it("register gives the next giga index, a leaf of 0, and keeps who the owner and updater are", async function () {
            assert.equal(await register(), 0n)
            const gigaIndex = await register()
            assert.equal(gigaIndex, 1n)
            assert.equal(await leafAt(gigaIndex), 0n)
            sameAddress(await l1Half.read.owners([gigaIndex]), owner.account.address)
            sameAddress(await l1Half.read.updaters([gigaIndex]), updater.account.address)
            // at GigaBridge the adapter itself is owner and updater, so the leaf only changes through the adapter
            sameAddress(await gigaBridge.read.indexPerOwner([gigaIndex]), l1Half.address)
            sameAddress(await gigaBridge.read.indexPerUpdater([gigaIndex]), l1Half.address)
        })

        it("only the owner sets another updater", async function () {
            const gigaIndex = await register()
            await viem.assertions.revertWithCustomError(l1Half.write.setUpdater([gigaIndex, stranger.account.address, 0n], { account: stranger.account }), l1Half, "OnlyOwner")
            await viem.assertions.revertWithCustomError(l1Half.write.setUpdater([gigaIndex, stranger.account.address, 0n], { account: updater.account }), l1Half, "OnlyOwner")
            await l1Half.write.setUpdater([gigaIndex, stranger.account.address, 0n], { account: owner.account })

            // the old updater is out, the new one is in
            const fromOldUpdater = await sendLeaf(66n, gigaIndex, 1n, updater)
            await viem.assertions.revertWithCustomError(l1Half.write.mockGigaLeafFromL2([fromOldUpdater.gigaLeaf, fromOldUpdater.gigaIndex, fromOldUpdater.leafFreshness, fromOldUpdater.l2BlockNumber, fromOldUpdater.l2Sender], { account: relayer.account }), l1Half, "OnlyUpdater")
            await relayLeaf(await sendLeaf(77n, gigaIndex, 1n, stranger))
            assert.equal(await leafAt(gigaIndex), 77n)
        })

        it("only the owner hands the leaf to another owner, address(0) locks the updater in", async function () {
            const gigaIndex = await register()
            await viem.assertions.revertWithCustomError(l1Half.write.transferOwner([gigaIndex, stranger.account.address], { account: stranger.account }), l1Half, "OnlyOwner")
            await l1Half.write.transferOwner([gigaIndex, stranger.account.address], { account: owner.account })
            sameAddress(await l1Half.read.owners([gigaIndex]), stranger.account.address)
            await viem.assertions.revertWithCustomError(l1Half.write.setUpdater([gigaIndex, owner.account.address, 0n], { account: owner.account }), l1Half, "OnlyOwner")

            await l1Half.write.transferOwner([gigaIndex, zeroAddress], { account: stranger.account })
            await viem.assertions.revertWithCustomError(l1Half.write.setUpdater([gigaIndex, stranger.account.address, 0n], { account: stranger.account }), l1Half, "OnlyOwner")
            sameAddress(await l1Half.read.updaters([gigaIndex]), updater.account.address)
        })
    })

    describe("a giga leaf goes from the L2 to L1", async function () {
        it("the message holds the leafFreshness and the sender the caller of the L2 half gave", async function () {
            const gigaIndex = await register()
            const message = await sendLeaf(11n, gigaIndex, 500n)
            assert.deepEqual([message.gigaLeaf, message.gigaIndex, message.leafFreshness], [11n, gigaIndex, 500n])
            sameAddress(message.l2Sender, updater.account.address)
        })

        it("relayed in the order they were sent: the last one is the leaf", async function () {
            await register(); const gigaIndex = await register()
            await relayLeaf(await sendLeaf(11n, gigaIndex, 1n))
            await relayLeaf(await sendLeaf(12n, gigaIndex, 2n))
            assert.equal(await leafAt(gigaIndex), 12n)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 2n)
        })

        it("relayed in the wrong order: the newest stays the leaf, the old one is only in leafHistory", async function () {
            await register(); const gigaIndex = await register()
            const first = await sendLeaf(11n, gigaIndex, 1n)
            const second = await sendLeaf(12n, gigaIndex, 2n)
            await relayLeaf(second)
            const rootBefore = await gigaBridge.read.gigaRoot()

            await relayLeaf(first) // does not revert, otherwise the rollup would keep the message stuck

            assert.equal(await leafAt(gigaIndex), 12n)
            assert.equal(await gigaBridge.read.gigaRoot(), rootBefore)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 2n)
            assert.equal(await gigaBridge.read.leafHistory([gigaIndex, 11n]), true, "the stale giga leaf can not be used in a sync tree")
        })

        it("the same leafFreshness twice: the one that arrives last is the leaf", async function () {
            const gigaIndex = await register()
            const first = await sendLeaf(11n, gigaIndex, 500n)
            const second = await sendLeaf(12n, gigaIndex, 500n)
            await relayLeaf(second); await relayLeaf(first)
            assert.equal(await leafAt(gigaIndex), 11n)
        })

        it("anyone gets through the L2 half, L1 refuses a sender that is not the updater", async function () {
            const gigaIndex = await register()
            const message = await sendLeaf(66n, gigaIndex, 1n, stranger)
            await viem.assertions.revertWithCustomErrorWithArgs(
                l1Half.write.mockGigaLeafFromL2([message.gigaLeaf, message.gigaIndex, message.leafFreshness, message.l2BlockNumber, message.l2Sender], { account: relayer.account }),
                l1Half, "OnlyUpdater", [gigaIndex, getAddress(stranger.account.address)]
            )
            assert.equal(await leafAt(gigaIndex), 0n)
        })

        it("a leaf this adapter did not register is refused", async function () {
            // registered straight at GigaBridge, so the adapter has no updater for it
            await gigaBridge.write.registerNewLeaf([5n, owner.account.address, updater.account.address])
            const message = await sendLeaf(66n, 0n, 1n)
            await viem.assertions.revertWithCustomError(l1Half.write.mockGigaLeafFromL2([message.gigaLeaf, message.gigaIndex, message.leafFreshness, message.l2BlockNumber, message.l2Sender], { account: relayer.account }), l1Half, "OnlyUpdater")
        })

        it("only the relayer hands in a message", async function () {
            const gigaIndex = await register()
            await viem.assertions.revertWithCustomError(l1Half.write.mockGigaLeafFromL2([11n, gigaIndex, 1n, 1n, updater.account.address], { account: updater.account }), l1Half, "OnlyRelayer")
        })
    })

    describe("a root goes from L1 to the L2", async function () {
        it("sendGigaRoot sends the current giga root with its type and size", async function () {
            await relayLeaf(await sendLeaf(11n, await register(), 1n))
            const message = await rootMessageOf(await l1Half.write.sendGigaRoot({ account: stranger.account }))
            assert.deepEqual([message.root, message.rootType, message.treeSize], [await gigaBridge.read.gigaRoot(), RootType.GIGA_ROOT, 1n])
        })

        it("the L2 half only knows a root after it arrived, then rootHistory is the same as on GigaBridge", async function () {
            await relayLeaf(await sendLeaf(11n, await register(), 1n))
            const message = await rootMessageOf(await l1Half.write.sendGigaRoot())
            assert.deepEqual(await l2Half.read.rootHistory([message.root]), [RootType.NOT_A_ROOT, 0n, 0n])
            await viem.assertions.revertWithCustomError(l2Half.write.pushGigaRoot([receiver.address, message.root]), l2Half, "UnknownGigaRoot")

            await relayRoot(message)

            assert.deepEqual(await l2Half.read.rootHistory([message.root]), await gigaBridge.read.rootHistory([message.root]))
        })

        it("pushGigaRoot hands a giga root to a receiver, pushSyncRoot refuses it", async function () {
            await relayLeaf(await sendLeaf(11n, await register(), 1n))
            const message = await rootMessageOf(await l1Half.write.sendGigaRoot())
            await relayRoot(message)

            await viem.assertions.revertWithCustomError(l2Half.write.pushSyncRoot([receiver.address, message.root]), l2Half, "UnknownSyncRoot")
            await l2Half.write.pushGigaRoot([receiver.address, message.root], { account: stranger.account })

            assert.deepEqual([await receiver.read.gigaRoot(), await receiver.read.gigaRootTreeSize()], [message.root, 1n])
            sameAddress(await receiver.read.gigaRootAdapter(), l2Half.address)
            assert.equal(await receiver.read.syncRoot(), 0n)
        })

        it("sendRoot sends a giga root the tree had before", async function () {
            const gigaIndex = await register()
            await relayLeaf(await sendLeaf(11n, gigaIndex, 1n))
            const oldGigaRoot = await gigaBridge.read.gigaRoot()
            await relayLeaf(await sendLeaf(12n, gigaIndex, 2n))
            assert.notEqual(await gigaBridge.read.gigaRoot(), oldGigaRoot)

            const message = await rootMessageOf(await l1Half.write.sendRoot([oldGigaRoot]))
            assert.deepEqual([message.root, message.rootType, message.treeSize], [oldGigaRoot, RootType.GIGA_ROOT, 1n])
            await relayRoot(message)
            await l2Half.write.pushGigaRoot([receiver.address, oldGigaRoot])
            assert.equal(await receiver.read.gigaRoot(), oldGigaRoot)
        })

        it("sendRoot sends a sync root: pushSyncRoot hands it out, pushGigaRoot refuses it", async function () {
            const syncRoot = await makeSyncRoot()
            const message = await rootMessageOf(await l1Half.write.sendRoot([syncRoot], { account: stranger.account }))
            assert.deepEqual([message.root, message.rootType, message.treeSize], [syncRoot, RootType.SYNC_ROOT, 4n])
            await relayRoot(message)
            assert.deepEqual((await l2Half.read.rootHistory([syncRoot])).slice(0, 2), [RootType.SYNC_ROOT, 4n])

            await viem.assertions.revertWithCustomError(l2Half.write.pushGigaRoot([receiver.address, syncRoot]), l2Half, "UnknownGigaRoot")
            await l2Half.write.pushSyncRoot([receiver.address, syncRoot], { account: stranger.account })

            assert.deepEqual([await receiver.read.syncRoot(), await receiver.read.syncRootTreeSize()], [syncRoot, 4n])
            sameAddress(await receiver.read.syncRootAdapter(), l2Half.address)
            assert.equal(await receiver.read.gigaRoot(), 0n)
        })

        it("the root a stale giga leaf made goes down as a sync root", async function () {
            const gigaIndex = await register()
            const first = await sendLeaf(11n, gigaIndex, 1n)
            await relayLeaf(await sendLeaf(12n, gigaIndex, 2n))
            const { logs } = await relayLeaf(first)
            const gigaTreeId = await gigaBridge.read.gigaTreeId()
            const [staleRoot, currentRoot] = parseEventLogs({ abi: gigaBridge.abi, logs, eventName: "NewRoot" }).filter((event) => event.args.treeId === gigaTreeId).map((event) => event.args.root)

            assert.equal((await rootMessageOf(await l1Half.write.sendRoot([staleRoot]))).rootType, RootType.SYNC_ROOT)
            assert.equal((await rootMessageOf(await l1Half.write.sendRoot([currentRoot]))).rootType, RootType.GIGA_ROOT)
        })

        it("sendRoot refuses a root GigaBridge never had", async function () {
            await viem.assertions.revertWithCustomErrorWithArgs(l1Half.write.sendRoot([123n]), l1Half, "UnknownRoot", [123n])
        })

        it("a contract without receiveSyncRoot can not be handed a sync root", async function () {
            const gigaRootOnly = await viem.deployContract("MockGigaRootOnlyReceiver")
            const syncRoot = await makeSyncRoot()
            await relayRoot(await rootMessageOf(await l1Half.write.sendRoot([syncRoot])))
            await relayRoot(await rootMessageOf(await l1Half.write.sendGigaRoot()))

            await assert.rejects(l2Half.write.pushSyncRoot([gigaRootOnly.address, syncRoot]))
            await viem.assertions.revertWithCustomError(l2Half.write.pushGigaRoot([gigaRootOnly.address, syncRoot]), l2Half, "UnknownGigaRoot")
            await l2Half.write.pushGigaRoot([gigaRootOnly.address, await gigaBridge.read.gigaRoot()])
            assert.equal(await gigaRootOnly.read.gigaRoot(), await gigaBridge.read.gigaRoot())
        })

        it("the L2 half never turns a giga root back into a sync root, a sync root can become a giga root", async function () {
            // ex: a root is sent as a sync root, becomes a giga root on L1 and is sent again
            await relayRoot({ root: 5n, rootType: RootType.SYNC_ROOT, treeSize: 4n, historyTreeSize: 6n })
            await relayRoot({ root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, historyTreeSize: 7n })
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 7n])

            // the rollup delivers the first message again, or delivered the second one first
            await relayRoot({ root: 5n, rootType: RootType.SYNC_ROOT, treeSize: 4n, historyTreeSize: 6n })
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 7n])
        })

        it("only the relayer hands in a root", async function () {
            await viem.assertions.revertWithCustomError(l2Half.write.mockRootFromL1([5n, RootType.GIGA_ROOT, 4n, 7n, 8n, 9n], { account: stranger.account }), l2Half, "OnlyRelayer")
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.NOT_A_ROOT, 0n, 0n])
        })
    })

    describe("a message goes from L1 to the L2", async function () {
        it("the receiver gets the data and who sent it on L1", async function () {
            const { logs } = await receiptOf(await l1Half.write.sendMessage([receiver.address, "0x1234"], { account: stranger.account }))
            const message = parseEventLogs({ abi: l1Half.abi, logs, eventName: "MessageToL2" })[0].args
            sameAddress(message.l1Sender, stranger.account.address)

            await l2Half.write.mockMessageFromL1([message.l1Sender, message.target, message.data], { account: relayer.account })

            sameAddress(await receiver.read.l1Sender(), stranger.account.address)
            sameAddress(await receiver.read.messageAdapter(), l2Half.address)
            assert.equal(await receiver.read.data(), "0x1234")
        })

        it("only the relayer hands in a message", async function () {
            await viem.assertions.revertWithCustomError(l2Half.write.mockMessageFromL1([stranger.account.address, receiver.address, "0x1234"], { account: stranger.account }), l2Half, "OnlyRelayer")
        })

        it("a message can not hand a receiver a root: it always lands in receiveMessage", async function () {
            // the calldata of receiveGigaRoot(123, 1, 2, 8, 9) as the message: it stays data, it is never called
            const madeUpRoot = encodeFunctionData({ abi: receiver.abi, functionName: "receiveGigaRoot", args: [123n, 1n, 2n, 8n, 9n] })
            const { logs } = await receiptOf(await l1Half.write.sendMessage([receiver.address, madeUpRoot], { account: stranger.account }))
            const message = parseEventLogs({ abi: l1Half.abi, logs, eventName: "MessageToL2" })[0].args
            await l2Half.write.mockMessageFromL1([message.l1Sender, message.target, message.data], { account: relayer.account })
            assert.equal(await receiver.read.data(), madeUpRoot)
            assert.equal(await receiver.read.gigaRoot(), 0n)
            assert.equal(await receiver.read.syncRoot(), 0n)
        })
    })
});
