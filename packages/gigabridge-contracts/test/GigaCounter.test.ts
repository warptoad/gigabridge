// gigaCounter: GigaBridge counts the updates of the giga tree, +1 on every registerNewLeaf and updateLeaf.
// Every root in rootHistory remembers the count it was made at, and the adapters bridge that number over with the
// root. So a contract on an L2 can tell which giga root is the most recent one.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { Address, getAddress, Hash, Log, parseEventLogs, zeroAddress } from "viem";
import type { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

/** IGigaBridge.RootType. `rootHistory` is a mapping, so a root that was never seen reads as NOT_A_ROOT. */
const RootType = { NOT_A_ROOT: 0, GIGA_ROOT: 1, SYNC_ROOT: 2 } as const

/** a root on its way from the L1 half to the L2 half */
type RootMessage = { root: bigint, rootType: number, treeSize: bigint, gigaCounter: bigint }

describe("gigaCounter", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [alice, relayer, owner, updater, stranger] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridge: GigaBridgeContractTestType;

    beforeEach(async () => {
        const fatImt = await viem.deployContract(FatImtContractName)
        const skinnyImt = await viem.deployContract(SkinnyImtContractName)
        const fatImtRead = await viem.deployContract(FatImtReadContractName)
        const skinnyImtRead = await viem.deployContract(SkinnyImtReadContractName)
        gigaBridge = await viem.deployContract(GigaBridgeContractName, [], {
            libraries: {
                [FatImtReadContractName]: fatImtRead.address,
                [SkinnyImtReadContractName]: skinnyImtRead.address,
                [FatImtContractName]: fatImt.address,
                [SkinnyImtContractName]: skinnyImt.address
            }
        });
    })

    const receiptOf = async (hash: Hash) => await publicClient.waitForTransactionReceipt({ hash })

    /** the roots a tx made in GigaBridge, in order. The reset of the sync tree is left out, that one has size 0 */
    async function newRootsOf(hash: Hash) {
        const { logs } = await receiptOf(hash)
        return parseEventLogs({ abi: gigaBridge.abi, logs, eventName: "NewRoot" }).filter((event) => event.args.size !== 0n).map((event) => event.args.root)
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

        it("starts at 1, a root that never existed has 0", async function () {
            assert.equal(await gigaBridge.read.gigaCounter(), 1n)
            assert.deepEqual(await gigaBridge.read.rootHistory([123n]), [RootType.NOT_A_ROOT, 0n, 0n])
        })

        it("goes up by one on every registerNewLeaf and updateLeaf, the new giga root gets that count", async function () {
            const firstRoot = await register(100n)
            assert.equal(await gigaBridge.read.gigaCounter(), 2n)
            assert.deepEqual(await gigaBridge.read.rootHistory([firstRoot]), [RootType.GIGA_ROOT, 1n, 2n])

            const secondRoot = await register(101n)
            assert.equal(await gigaBridge.read.gigaCounter(), 3n)
            assert.deepEqual(await gigaBridge.read.rootHistory([secondRoot]), [RootType.GIGA_ROOT, 2n, 3n])

            const [thirdRoot] = await update(200n, 0n, 1n)
            assert.equal(await gigaBridge.read.gigaCounter(), 4n)
            assert.deepEqual(await gigaBridge.read.rootHistory([thirdRoot]), [RootType.GIGA_ROOT, 2n, 4n])

            // the older roots keep the count they were made at
            assert.deepEqual(await gigaBridge.read.rootHistory([firstRoot]), [RootType.GIGA_ROOT, 1n, 2n])
            assert.deepEqual(await gigaBridge.read.rootHistory([secondRoot]), [RootType.GIGA_ROOT, 2n, 3n])
        })

        it("the root the giga tree has now always has the count of gigaCounter", async function () {
            await register(100n)
            await register(101n)
            await update(200n, 0n, 5n)
            await update(999n, 0n, 1n) // stale
            await update(201n, 1n, 0n)
            const [, , gigaCounterOfRoot] = await gigaBridge.read.rootHistory([await gigaBridge.read.gigaRoot()])
            assert.equal(gigaCounterOfRoot, await gigaBridge.read.gigaCounter())
            assert.equal(gigaCounterOfRoot, 6n)
        })

        it("a stale update counts once: both of its roots get the new count", async function () {
            await register(100n)
            await register(101n)
            await update(200n, 0n, 5n)
            assert.equal(await gigaBridge.read.gigaCounter(), 4n)

            // the giga root ends where it started, the count still goes up
            const rootBefore = await gigaBridge.read.gigaRoot()
            const [staleRoot, currentRoot] = await update(999n, 0n, 1n)
            assert.equal(currentRoot, rootBefore)
            assert.equal(await gigaBridge.read.gigaCounter(), 5n)
            assert.deepEqual(await gigaBridge.read.rootHistory([staleRoot]), [RootType.SYNC_ROOT, 2n, 5n])
            assert.deepEqual(await gigaBridge.read.rootHistory([currentRoot]), [RootType.GIGA_ROOT, 2n, 5n])
        })

        it("a giga root the tree had before gets the new count when the tree gets it again", async function () {
            await register(100n)
            const rootAt3 = await register(101n)
            await update(200n, 0n, 1n)
            const [rootAt5] = await update(100n, 0n, 2n)
            assert.equal(rootAt5, rootAt3)
            assert.deepEqual(await gigaBridge.read.rootHistory([rootAt3]), [RootType.GIGA_ROOT, 2n, 5n])
        })

        it("the root in between of a stale update leaves a giga root alone: its type and its count", async function () {
            const rootAt2 = await register(100n)
            await update(200n, 0n, 10n)
            // stale, and the root with the stale leaf in it is the giga root the tree had at count 2
            const [staleRoot, currentRoot] = await update(100n, 0n, 3n)
            assert.equal(staleRoot, rootAt2)
            assert.deepEqual(await gigaBridge.read.rootHistory([rootAt2]), [RootType.GIGA_ROOT, 1n, 2n])
            assert.deepEqual(await gigaBridge.read.rootHistory([currentRoot]), [RootType.GIGA_ROOT, 1n, 4n])
        })

        it("a sync root gets the count the giga tree is at, making a sync tree does not count", async function () {
            for (let i = 0n; i < 4n; i++) await register(100n + i)
            assert.equal(await gigaBridge.read.gigaCounter(), 5n)

            const syncRoot = await createSyncTree([101n, 103n], [1n, 3n])
            assert.deepEqual(await gigaBridge.read.rootHistory([syncRoot]), [RootType.SYNC_ROOT, 4n, 5n])
            assert.equal(await gigaBridge.read.gigaCounter(), 5n)
        })

        it("the same sync root made again later gets the new count", async function () {
            for (let i = 0n; i < 4n; i++) await register(100n + i)
            const syncRoot = await createSyncTree([101n, 103n], [1n, 3n])
            assert.deepEqual(await gigaBridge.read.rootHistory([syncRoot]), [RootType.SYNC_ROOT, 4n, 5n])

            await register(104n)
            await update(200n, 0n, 1n)
            assert.equal(await createSyncTree([101n, 103n], [1n, 3n]), syncRoot)
            assert.deepEqual(await gigaBridge.read.rootHistory([syncRoot]), [RootType.SYNC_ROOT, 4n, 7n])
        })

        it("a sync tree with the leaves of an old giga root does not make that giga root look recent", async function () {
            await register(100n)
            const oldGigaRoot = await register(101n)
            await register(102n)
            await update(200n, 0n, 1n)
            assert.equal(await gigaBridge.read.gigaCounter(), 5n)

            // anyone can make this sync tree, it has the root the giga tree had at count 3
            assert.equal(await createSyncTree([100n, 101n], [0n, 1n]), oldGigaRoot)
            assert.deepEqual(await gigaBridge.read.rootHistory([oldGigaRoot]), [RootType.GIGA_ROOT, 2n, 3n])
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
            return await receiptOf(await l2Half.write.mockRootFromL1([message.root, message.rootType, message.treeSize, message.gigaCounter], { account: relayer.account }))
        }

        it("sendGigaRoot sends the count along, the L2 half stores it and pushGigaRoot hands it to the receiver", async function () {
            await leafFromL2(11n, await register(), 1n)
            const message = await rootMessageOf(await l1Half.write.sendGigaRoot())
            assert.equal(message.gigaCounter, 3n)
            assert.equal(message.gigaCounter, await gigaBridge.read.gigaCounter())

            await relayRoot(message)
            assert.deepEqual(await l2Half.read.rootHistory([message.root]), [RootType.GIGA_ROOT, 1n, 3n])
            assert.deepEqual(await l2Half.read.rootHistory([message.root]), await gigaBridge.read.rootHistory([message.root]))

            await l2Half.write.pushGigaRoot([receiver.address, message.root], { account: stranger.account })
            assert.deepEqual(
                [await receiver.read.gigaRoot(), await receiver.read.gigaRootTreeSize(), await receiver.read.gigaRootGigaCounter()],
                [message.root, 1n, 3n]
            )
        })

        it("giga roots that arrive in the wrong order: the count says which one is the most recent", async function () {
            const gigaIndex = await register()
            const [olderRoot] = await leafFromL2(11n, gigaIndex, 1n)
            const [newerRoot] = await leafFromL2(12n, gigaIndex, 2n)
            const olderMessage = await rootMessageOf(await l1Half.write.sendRoot([olderRoot]))
            const newerMessage = await rootMessageOf(await l1Half.write.sendGigaRoot())
            assert.equal(newerMessage.root, newerRoot)

            // the rollup delivers the newer one first
            await relayRoot(newerMessage)
            await relayRoot(olderMessage)

            const [, , newerCount] = await l2Half.read.rootHistory([newerRoot])
            const [, , olderCount] = await l2Half.read.rootHistory([olderRoot])
            assert.deepEqual([olderCount, newerCount], [3n, 4n])

            // the receiver gets the count with every root, the last one it was handed is not the most recent one here
            await l2Half.write.pushGigaRoot([receiver.address, newerRoot])
            assert.equal(await receiver.read.gigaRootGigaCounter(), 4n)
            await l2Half.write.pushGigaRoot([receiver.address, olderRoot])
            assert.equal(await receiver.read.gigaRootGigaCounter(), 3n)
        })

        it("a sync root goes over with the count the giga tree was at, pushSyncRoot hands it to the receiver", async function () {
            for (let i = 0n; i < 4n; i++) await leafFromL2(10n + i, await register(), 1n)
            const syncRoot = (await newRootsOf(await gigaBridge.write.createNewSyncTree([[11n, 13n], [1n, 3n]]))).at(-1)!
            // 4 leaves registered and 4 updated
            assert.equal(await gigaBridge.read.gigaCounter(), 9n)

            const message = await rootMessageOf(await l1Half.write.sendRoot([syncRoot]))
            assert.deepEqual([message.rootType, message.treeSize, message.gigaCounter], [RootType.SYNC_ROOT, 4n, 9n])
            await relayRoot(message)
            assert.deepEqual(await l2Half.read.rootHistory([syncRoot]), [RootType.SYNC_ROOT, 4n, 9n])

            await l2Half.write.pushSyncRoot([receiver.address, syncRoot])
            assert.deepEqual(
                [await receiver.read.syncRoot(), await receiver.read.syncRootTreeSize(), await receiver.read.syncRootGigaCounter()],
                [syncRoot, 4n, 9n]
            )
        })

        it("the count of a root on the L2 half never goes down", async function () {
            // ex: the giga tree had root 5 at count 9 and again at count 12, and it was sent 3 times
            await relayRoot({ root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, gigaCounter: 9n })
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 9n])

            // an older message arrives late: nothing changes
            await relayRoot({ root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, gigaCounter: 6n })
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 9n])

            // the same message again: nothing changes
            await relayRoot({ root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, gigaCounter: 9n })
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 9n])

            // a newer one goes in
            await relayRoot({ root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, gigaCounter: 12n })
            assert.deepEqual(await l2Half.read.rootHistory([5n]), [RootType.GIGA_ROOT, 4n, 12n])
        })

        it("the same goes for a sync root that was made again later", async function () {
            await relayRoot({ root: 7n, rootType: RootType.SYNC_ROOT, treeSize: 4n, gigaCounter: 8n })
            await relayRoot({ root: 7n, rootType: RootType.SYNC_ROOT, treeSize: 4n, gigaCounter: 6n })
            assert.deepEqual(await l2Half.read.rootHistory([7n]), [RootType.SYNC_ROOT, 4n, 8n])

            await relayRoot({ root: 7n, rootType: RootType.SYNC_ROOT, treeSize: 4n, gigaCounter: 10n })
            assert.deepEqual(await l2Half.read.rootHistory([7n]), [RootType.SYNC_ROOT, 4n, 10n])
        })

        it("a sync root that became a giga root gets the count of the giga root, in any order", async function () {
            // on L1 the giga root is always the later one: root 5 was a sync root at count 6, a giga root at count 7
            const asSyncRoot = { root: 5n, rootType: RootType.SYNC_ROOT, treeSize: 4n, gigaCounter: 6n }
            const asGigaRoot = { root: 5n, rootType: RootType.GIGA_ROOT, treeSize: 4n, gigaCounter: 7n }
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

        it("rootHistory and both push functions hand out the count of GigaBridge", async function () {
            await l1Adapter.write.register([owner.account.address, updater.account.address, zeroAddress])
            const [olderRoot] = await newRootsOf(await l1Adapter.write.updateLeaf([11n, 0n, 5n], { account: updater.account }))
            // stale: the root in between is a sync root
            const [syncRoot, currentRoot] = await newRootsOf(await l1Adapter.write.updateLeaf([12n, 0n, 1n], { account: updater.account }))
            assert.equal(currentRoot, olderRoot)
            assert.equal(await gigaBridge.read.gigaCounter(), 4n)

            assert.deepEqual(await l1Adapter.read.rootHistory([currentRoot]), [RootType.GIGA_ROOT, 1n, 4n])
            assert.deepEqual(await l1Adapter.read.rootHistory([syncRoot]), [RootType.SYNC_ROOT, 1n, 4n])

            await l1Adapter.write.pushGigaRoot([receiver.address, currentRoot])
            assert.equal(await receiver.read.gigaRootGigaCounter(), 4n)
            await l1Adapter.write.pushSyncRoot([receiver.address, syncRoot])
            assert.equal(await receiver.read.syncRootGigaCounter(), 4n)
        })
    })
})
