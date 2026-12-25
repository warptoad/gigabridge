// historyTreeSize: every root in rootHistory remembers the size the history tree had right after that root went in,
// and the adapters bridge that number over with the root. Higher = newer, so a contract on an L2 can tell which giga
// root is the most recent one. What is in the history tree itself is in HistoryTree.test.ts
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { getAddress, Hash, Log, parseEventLogs, zeroAddress } from "viem";
import type { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

/** IGigaBridge.RootType. `rootHistory` is a mapping, so a root that was never seen reads as NOT_A_ROOT. */
const RootType = { NOT_A_ROOT: 0, GIGA_ROOT: 1, SYNC_ROOT: 2 } as const

/** a root on its way from the L1 half to the L2 half. The history root is left out in messages made by hand here, see HistoryRootBridge.test.ts for those */
type RootMessage = { root: bigint, rootType: number, treeSize: bigint, historyTreeSize: bigint, messageHistoryRoot?: bigint, messageHistoryTreeSize?: bigint }

describe("historyTreeSize of a root", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [alice, relayer, owner, updater, stranger] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridge: GigaBridgeContractTestType;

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
    })

    const receiptOf = async (hash: Hash) => await publicClient.waitForTransactionReceipt({ hash })

    /** the roots the giga tree and the sync tree got in a tx, in order. The reset of the sync tree is left out, that one has size 0 */
    async function newRootsOf(hash: Hash) {
        const { logs } = await receiptOf(hash)
        const historyTreeId = await gigaBridge.read.historyTreeId()
        return parseEventLogs({ abi: gigaBridge.abi, logs, eventName: "NewRoot" }).filter((event) => event.args.treeId !== historyTreeId && event.args.size !== 0n).map((event) => event.args.root)
    }

    describe("GigaBridge", async function () {
        const aliceAddress = alice.account.address

        /** alice registers a leaf, she is its updater too. Hands back the giga root after it */
        async function register(gigaLeaf: bigint) {
            return (await newRootsOf(await gigaBridge.write.registerNewLeaf([gigaLeaf, aliceAddress, aliceAddress]))).at(-1)!
        }

        /** hands back the roots the update made: 1, or 2 when it was stale */
        async function update(gigaLeaf: bigint, gigaIndex: bigint, leafFreshness: bigint) {
            return await newRootsOf(await gigaBridge.write.updateLeaf([gigaLeaf, gigaIndex, leafFreshness]))
        }

        /** hands back the root of the sync tree */
        async function createSyncTree(values: bigint[], indexes: bigint[]) {
            return (await newRootsOf(await gigaBridge.write.createNewSyncTree([values, indexes]))).at(-1)!
        }

        it("starts at 0, a root that never existed has 0", async function () {
            assert.equal(await gigaBridge.read.historyTreeSize(), 0n)
            assert.deepEqual(await gigaBridge.read.rootHistory([123n]), [RootType.NOT_A_ROOT, 0n, 0n])
        })

        it("goes up by one on every registerNewLeaf and updateLeaf, the new giga root gets that size", async function () {
            const firstRoot = await register(100n)
            assert.equal(await gigaBridge.read.historyTreeSize(), 1n)
            assert.deepEqual(await gigaBridge.read.rootHistory([firstRoot]), [RootType.GIGA_ROOT, 1n, 1n])

            const secondRoot = await register(101n)
            assert.equal(await gigaBridge.read.historyTreeSize(), 2n)
            assert.deepEqual(await gigaBridge.read.rootHistory([secondRoot]), [RootType.GIGA_ROOT, 2n, 2n])

            const [thirdRoot] = await update(200n, 0n, 1n)
            assert.equal(await gigaBridge.read.historyTreeSize(), 3n)
            assert.deepEqual(await gigaBridge.read.rootHistory([thirdRoot]), [RootType.GIGA_ROOT, 2n, 3n])

            // the older roots keep the size they were made at
            assert.deepEqual(await gigaBridge.read.rootHistory([firstRoot]), [RootType.GIGA_ROOT, 1n, 1n])
            assert.deepEqual(await gigaBridge.read.rootHistory([secondRoot]), [RootType.GIGA_ROOT, 2n, 2n])
        })

        it("the giga root of right now always has the highest size of all giga roots", async function () {
            const gigaRoots = new Set<bigint>()
            async function checkNewest() {
                const gigaRoot = await gigaBridge.read.gigaRoot()
                gigaRoots.add(gigaRoot)
                const [, , newestSize] = await gigaBridge.read.rootHistory([gigaRoot])
                for (const otherRoot of gigaRoots) {
                    if (otherRoot === gigaRoot) continue
                    const [, , otherSize] = await gigaBridge.read.rootHistory([otherRoot])
                    assert.ok(otherSize < newestSize)
                }
            }

            await register(100n)
            await checkNewest()
            await register(101n)
            await checkNewest()
            await update(200n, 0n, 5n)
            await checkNewest()
            await update(999n, 0n, 1n) // stale
            await checkNewest()
            await createSyncTree([101n], [1n])
            await checkNewest()
            await createSyncTree([100n, 101n], [0n, 1n]) // the leaves of an old giga root
            await checkNewest()
            await update(100n, 0n, 6n) // back to an old giga root
            await checkNewest()
            assert.equal(gigaRoots.size, 3)
        })

        it("a stale update adds 2: first its sync root, then the current giga root again", async function () {
            await register(100n)
            await register(101n)
            await update(200n, 0n, 5n)
            assert.equal(await gigaBridge.read.historyTreeSize(), 3n)

            // the giga root ends where it started, it still gets a new size. So it is still the newest root
            const rootBefore = await gigaBridge.read.gigaRoot()
            const [staleRoot, currentRoot] = await update(999n, 0n, 1n)
            assert.equal(currentRoot, rootBefore)
            assert.equal(await gigaBridge.read.historyTreeSize(), 5n)
            assert.deepEqual(await gigaBridge.read.rootHistory([staleRoot]), [RootType.SYNC_ROOT, 2n, 4n])
            assert.deepEqual(await gigaBridge.read.rootHistory([currentRoot]), [RootType.GIGA_ROOT, 2n, 5n])
        })

        it("a giga root the tree had before gets the new size when the tree gets it again", async function () {
            await register(100n)
            const rootAt2 = await register(101n)
            await update(200n, 0n, 1n)
            const [rootAt4] = await update(100n, 0n, 2n)
            assert.equal(rootAt4, rootAt2)
            assert.deepEqual(await gigaBridge.read.rootHistory([rootAt2]), [RootType.GIGA_ROOT, 2n, 4n])
        })

        it("the root in between of a stale update leaves a giga root alone: its type and its size", async function () {
            const rootAt1 = await register(100n)
            await update(200n, 0n, 10n)
            // stale, and the root with the stale leaf in it is the giga root the tree had at size 1. So it adds nothing
            const [staleRoot, currentRoot] = await update(100n, 0n, 3n)
            assert.equal(staleRoot, rootAt1)
            assert.deepEqual(await gigaBridge.read.rootHistory([rootAt1]), [RootType.GIGA_ROOT, 1n, 1n])
            assert.deepEqual(await gigaBridge.read.rootHistory([currentRoot]), [RootType.GIGA_ROOT, 1n, 3n])
        })

        it("a sync root adds one too, the current giga root keeps its own size", async function () {
            for (let i = 0n; i < 4n; i++) await register(100n + i)
            const syncRoot = await createSyncTree([101n, 103n], [1n, 3n])
            assert.equal(await gigaBridge.read.historyTreeSize(), 5n)
            assert.deepEqual(await gigaBridge.read.rootHistory([syncRoot]), [RootType.SYNC_ROOT, 4n, 5n])
            assert.deepEqual(await gigaBridge.read.rootHistory([await gigaBridge.read.gigaRoot()]), [RootType.GIGA_ROOT, 4n, 4n])
        })

        it("the same sync root made again later gets the new size", async function () {
            for (let i = 0n; i < 4n; i++) await register(100n + i)
            const syncRoot = await createSyncTree([101n, 103n], [1n, 3n])
            assert.deepEqual(await gigaBridge.read.rootHistory([syncRoot]), [RootType.SYNC_ROOT, 4n, 5n])

            await register(104n)
            await update(200n, 0n, 1n)
            assert.equal(await createSyncTree([101n, 103n], [1n, 3n]), syncRoot)
            assert.deepEqual(await gigaBridge.read.rootHistory([syncRoot]), [RootType.SYNC_ROOT, 4n, 8n])
        })

        it("a sync tree with the leaves of an old giga root does not make that giga root look recent", async function () {
            await register(100n)
            const oldGigaRoot = await register(101n)
            await register(102n)
            await update(200n, 0n, 1n)

            // anyone can make this sync tree, it has the root the giga tree had at size 2
            assert.equal(await createSyncTree([100n, 101n], [0n, 1n]), oldGigaRoot)
            assert.deepEqual(await gigaBridge.read.rootHistory([oldGigaRoot]), [RootType.GIGA_ROOT, 2n, 2n])
            assert.equal(await gigaBridge.read.historyTreeSize(), 4n)
        })
    })

    describe("adapter of an L2", async function () {
        let l1Half: ContractReturnType<"MockAdapterL1">;
        let l2Half: ContractReturnType<"MockAdapterL2">;
        let receiver: ContractReturnType<"MockReceiver">;

        beforeEach(async () => {
            l1Half = await viem.deployContract("MockAdapterL1", [gigaBridge.address, alice.account.address, relayer.account.address])
            l2Half = await viem.deployContract("MockAdapterL2", [alice.account.address, relayer.account.address])
            await l1Half.write.initialize([l2Half.address])
            await l2Half.write.initialize([l1Half.address])
            receiver = await viem.deployContract("MockReceiver")
        })

        /** registers a leaf at the L1 half and hands back its giga index */
        async function register() {
            const { logs } = await receiptOf(await l1Half.write.register([owner.account.address, updater.account.address, zeroAddress]))
            // GigaBridge emits a LeafRegistered too, so only take the one of the adapter
            const adapterLogs = logs.filter((log: Log) => getAddress(log.address) === getAddress(l1Half.address))
            return parseEventLogs({ abi: l1Half.abi, logs: adapterLogs, eventName: "LeafRegistered" })[0].args.gigaIndex
        }

        /** the relayer plays the rollup: a giga leaf of the updater arrives at the L1 half. Hands back the roots it made */
        async function leafFromL2(gigaLeaf: bigint, gigaIndex: bigint, leafFreshness: bigint) {
            return await newRootsOf(await l1Half.write.mockGigaLeafFromL2([gigaLeaf, gigaIndex, leafFreshness, 1n, updater.account.address], { account: relayer.account }))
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

        it("sendGigaRoot sends it along, the L2 half stores it and pushGigaRoot hands it to the receiver", async function () {
            await leafFromL2(11n, await register(), 1n)
            const message = await rootMessageOf(await l1Half.write.sendGigaRoot())
            assert.equal(message.historyTreeSize, 2n)

            await relayRoot(message)
            assert.deepEqual(await l2Half.read.rootHistory([message.root]), [RootType.GIGA_ROOT, 1n, 2n])
            assert.deepEqual(await l2Half.read.rootHistory([message.root]), await gigaBridge.read.rootHistory([message.root]))

            await l2Half.write.pushGigaRoot([receiver.address, message.root], { account: stranger.account })
            assert.deepEqual(
                [await receiver.read.gigaRoot(), await receiver.read.gigaRootTreeSize(), await receiver.read.gigaRootHistoryTreeSize()],
                [message.root, 1n, 2n]
            )
        })

        it("giga roots that arrive in the wrong order: it says which one is the most recent", async function () {
            const gigaIndex = await register()
            const [olderRoot] = await leafFromL2(11n, gigaIndex, 1n)
            const [newerRoot] = await leafFromL2(12n, gigaIndex, 2n)
            const olderMessage = await rootMessageOf(await l1Half.write.sendRoot([olderRoot]))
            const newerMessage = await rootMessageOf(await l1Half.write.sendGigaRoot())
            assert.equal(newerMessage.root, newerRoot)

            // the rollup delivers the newer one first
            await relayRoot(newerMessage)
            await relayRoot(olderMessage)

            const [, , newerSize] = await l2Half.read.rootHistory([newerRoot])
            const [, , olderSize] = await l2Half.read.rootHistory([olderRoot])
            assert.deepEqual([olderSize, newerSize], [2n, 3n])

            // the receiver gets it with every root, the last one it was handed is not the most recent one here
            await l2Half.write.pushGigaRoot([receiver.address, newerRoot])
            assert.equal(await receiver.read.gigaRootHistoryTreeSize(), 3n)
            await l2Half.write.pushGigaRoot([receiver.address, olderRoot])
            assert.equal(await receiver.read.gigaRootHistoryTreeSize(), 2n)
        })

        it("a sync root goes over with its own size, pushSyncRoot hands it to the receiver", async function () {
            for (let i = 0n; i < 4n; i++) await leafFromL2(10n + i, await register(), 1n)
            const syncRoot = (await newRootsOf(await gigaBridge.write.createNewSyncTree([[11n, 13n], [1n, 3n]]))).at(-1)!

            // 4 leaves registered, 4 updated and 1 sync tree
            const message = await rootMessageOf(await l1Half.write.sendRoot([syncRoot]))
            assert.deepEqual([message.rootType, message.treeSize, message.historyTreeSize], [RootType.SYNC_ROOT, 4n, 9n])
            await relayRoot(message)
            assert.deepEqual(await l2Half.read.rootHistory([syncRoot]), [RootType.SYNC_ROOT, 4n, 9n])

            await l2Half.write.pushSyncRoot([receiver.address, syncRoot])
            assert.deepEqual(
                [await receiver.read.syncRoot(), await receiver.read.syncRootTreeSize(), await receiver.read.syncRootHistoryTreeSize()],
                [syncRoot, 4n, 9n]
            )
        })

        it("the size of a root on the L2 half never goes down", async function () {
            // ex: the giga tree had root 5 at size 9 and again at size 12, and it was sent 3 times
            await relayRoot({ root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, historyTreeSize: 9n })
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 9n])

            // an older message arrives late: nothing changes
            await relayRoot({ root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, historyTreeSize: 6n })
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 9n])

            // the same message again: nothing changes
            await relayRoot({ root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, historyTreeSize: 9n })
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 9n])

            // a newer one goes in
            await relayRoot({ root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, historyTreeSize: 12n })
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 12n])
        })

        it("the same goes for a sync root that was made again later", async function () {
            await relayRoot({ root: 7n, rootType: RootType.SYNC_ROOT, treeSize: 4n, historyTreeSize: 8n })
            await relayRoot({ root: 7n, rootType: RootType.SYNC_ROOT, treeSize: 4n, historyTreeSize: 6n })
            assert.deepEqual(await l2Half.read.rootHistory([7n]), [RootType.SYNC_ROOT, 4n, 8n])

            await relayRoot({ root: 7n, rootType: RootType.SYNC_ROOT, treeSize: 4n, historyTreeSize: 10n })
            assert.deepEqual(await l2Half.read.rootHistory([7n]), [RootType.SYNC_ROOT, 4n, 10n])
        })

        it("a sync root that became a giga root gets the size of the giga root, in any order", async function () {
            // on L1 the giga root is always the later one: root 5 was a sync root at size 6, a giga root at size 7
            const asSyncRoot = { root: 5n, rootType: RootType.SYNC_ROOT, treeSize: 4n, historyTreeSize: 6n }
            const asGigaRoot = { root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, historyTreeSize: 7n }
            await relayRoot(asSyncRoot)
            await relayRoot(asGigaRoot)
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 7n])

            await relayRoot(asGigaRoot)
            await relayRoot(asSyncRoot)
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 7n])
        })
    })

    describe("L1Adapter", async function () {
        let l1Adapter: ContractReturnType<"L1Adapter">;
        let receiver: ContractReturnType<"MockReceiver">;

        beforeEach(async () => {
            l1Adapter = await viem.deployContract("L1Adapter", [gigaBridge.address])
            receiver = await viem.deployContract("MockReceiver")
        })

        it("rootHistory and both push functions hand out the size GigaBridge has for that root", async function () {
            await l1Adapter.write.register([owner.account.address, updater.account.address, zeroAddress])
            const [olderRoot] = await newRootsOf(await l1Adapter.write.updateLeaf([11n, 0n, 5n], { account: updater.account }))
            // stale: the root in between is a sync root, then the current giga root goes in again
            const [syncRoot, currentRoot] = await newRootsOf(await l1Adapter.write.updateLeaf([12n, 0n, 1n], { account: updater.account }))
            assert.equal(currentRoot, olderRoot)

            assert.deepEqual(await l1Adapter.read.rootHistory([syncRoot]), [RootType.SYNC_ROOT, 1n, 3n])
            assert.deepEqual(await l1Adapter.read.rootHistory([currentRoot]), [RootType.GIGA_ROOT, 1n, 4n])

            await l1Adapter.write.pushSyncRoot([receiver.address, syncRoot])
            assert.equal(await receiver.read.syncRootHistoryTreeSize(), 3n)
            await l1Adapter.write.pushGigaRoot([receiver.address, currentRoot])
            assert.equal(await receiver.read.gigaRootHistoryTreeSize(), 4n)
        })
    })
})
