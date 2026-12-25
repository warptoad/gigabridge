// updateLeaf(_gigaLeaf, _gigaIndex, _leafFreshness): the same or a higher leafFreshness goes in the giga tree,
// a lower one is stale: it goes in and right back out, so it only lands in leafHistory.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { parseEventLogs } from "viem";

import { GigaBridge } from "../../gigabridge-js/src/GigaBridge.js"
import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

/** IGigaBridge.RootType. `rootHistory` is a mapping, so a root that was never seen reads as NOT_A_ROOT. */
const RootType = { NOT_A_ROOT: 0, GIGA_ROOT: 1, SYNC_ROOT: 2 } as const
const NOT_UPDATER = "msg.sender is not an authorized updater for this _gigaIndex"

describe("leafFreshness", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [alice, bob] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridgeContract: GigaBridgeContractTestType;
    /** what the giga tree should hold, kept up to date by hand in every test */
    let leaves: bigint[];

    /** a GigaBridge with `amountLeaves` leaves, leaf i has value i + 100. alice is owner and updater of all of them */
    async function deploy(amountLeaves: number) {
        const fatImt = await viem.deployContract(FatImtContractName)
        const skinnyImt = await viem.deployContract(SkinnyImtContractName)
        const skinnyImtStorage = await viem.deployContract(SkinnyImtStorageContractName)
        const fatImtRead = await viem.deployContract(FatImtReadContractName)
        const skinnyImtRead = await viem.deployContract(SkinnyImtReadContractName)
        const deployed = await viem.deployContract(GigaBridgeContractName, [], {
            libraries: {
                [FatImtReadContractName]: fatImtRead.address,
                [SkinnyImtReadContractName]: skinnyImtRead.address,
                [FatImtContractName]: fatImt.address,
                [SkinnyImtContractName]: skinnyImt.address,
                [SkinnyImtStorageContractName]: skinnyImtStorage.address
            }
        });
        const owner = alice.account.address
        const registered: bigint[] = []
        for (let i = 0; i < amountLeaves; i++) {
            await deployed.write.registerNewLeaf([BigInt(i) + 100n, owner, owner])
            registered.push(BigInt(i) + 100n)
        }
        return { deployed, registered }
    }

    beforeEach(async () => {
        const { deployed, registered } = await deploy(8)
        gigaBridgeContract = deployed
        leaves = registered
    })

    /** sends updateLeaf straight to the contract and hands back what it did */
    async function update(gigaLeaf: bigint, gigaIndex: bigint, leafFreshness: bigint) {
        // what the call returns, read before it is sent
        const { result: returnedRoot } = await gigaBridgeContract.simulate.updateLeaf([gigaLeaf, gigaIndex, leafFreshness], { account: alice.account.address })
        const txHash = await gigaBridgeContract.write.updateLeaf([gigaLeaf, gigaIndex, leafFreshness])
        const txReceipt = await publicClient.waitForTransactionReceipt({ hash: txHash })
        // only the events of the giga tree. The ones of the history tree are in HistoryTree.test.ts
        const gigaTreeId = await gigaBridgeContract.read.gigaTreeId()
        const events = parseEventLogs({ abi: gigaBridgeContract.abi, logs: txReceipt.logs }).filter((event) => "treeId" in event.args && event.args.treeId === gigaTreeId)
        const newRoots = parseEventLogs({ abi: gigaBridgeContract.abi, logs: txReceipt.logs, eventName: "NewRoot" }).filter((event) => event.args.treeId === gigaTreeId).map((event) => event.args.root)
        // a stale update does the whole update twice: the stale leaf in, then the current leaf back
        return { txHash, returnedRoot, isStale: newRoots.length === 2, newRoots, eventNames: events.map((event) => event.eventName) }
    }

    /** the giga tree as a fresh js instance reads it from storage */
    async function treeLeaves() {
        const fresh = new GigaBridge(publicClient, alice, gigaBridgeContract.address)
        await fresh.gigaTree.cache.sync()
        return fresh.gigaTree.pinned.leaves
    }

    describe("in the tree or stale", async function () {
        it("a new leaf starts at leafFreshness 0", async function () {
            assert.equal(await gigaBridgeContract.read.leafFreshness([2n]), 0n)
        })

        it("a higher leafFreshness goes in the tree", async function () {
            const { returnedRoot, eventNames } = await update(200n, 2n, 10n); leaves[2] = 200n
            assert.deepEqual(await treeLeaves(), leaves)
            assert.equal(await gigaBridgeContract.read.leafFreshness([2n]), 10n)
            assert.equal(returnedRoot, await gigaBridgeContract.read.gigaRoot())
            assert.deepEqual(eventNames, ["UpdatedLeaf", "NewRoot"])
            assert.deepEqual((await gigaBridgeContract.read.rootHistory([returnedRoot])).slice(0, 2), [RootType.GIGA_ROOT, 8n])
        })

        it("the same leafFreshness overwrites, ex: someone without such a number always passes 0", async function () {
            await update(200n, 2n, 0n)
            await update(201n, 2n, 0n); leaves[2] = 201n
            assert.deepEqual(await treeLeaves(), leaves)
            await update(300n, 3n, 7n)
            const { isStale } = await update(301n, 3n, 7n); leaves[3] = 301n
            assert.equal(isStale, false)
            assert.deepEqual(await treeLeaves(), leaves)
        })

        it("a lower leafFreshness is stale: tree, root and leafFreshness stay, the value is only in leafHistory", async function () {
            await update(200n, 2n, 10n); leaves[2] = 200n
            const rootBefore = await gigaBridgeContract.read.gigaRoot()
            assert.equal(await gigaBridgeContract.read.leafHistory([2n, 999n]), false)

            const { returnedRoot, newRoots, eventNames } = await update(999n, 2n, 5n)

            assert.equal(await gigaBridgeContract.read.gigaRoot(), rootBefore, "giga root moved")
            assert.equal(returnedRoot, rootBefore, "returned root is not the current giga root")
            assert.deepEqual(await treeLeaves(), leaves, "tree changed")
            assert.equal(await gigaBridgeContract.read.leafFreshness([2n]), 10n, "leafFreshness of the leaf changed")
            assert.equal(await gigaBridgeContract.read.leafHistory([2n, 999n]), true, "stale value is not in leafHistory")
            assert.deepEqual(eventNames, ["UpdatedLeaf", "NewRoot", "UpdatedLeaf", "NewRoot"])

            // the root in between is a SYNC_ROOT with the size of the giga tree, the current root is still a GIGA_ROOT
            assert.equal(newRoots[1], rootBefore)
            assert.deepEqual((await gigaBridgeContract.read.rootHistory([newRoots[0]])).slice(0, 2), [RootType.SYNC_ROOT, 8n])
            assert.deepEqual((await gigaBridgeContract.read.rootHistory([rootBefore])).slice(0, 2), [RootType.GIGA_ROOT, 8n])

            // a newer one still goes in after it
            await update(201n, 2n, 11n); leaves[2] = 201n
            assert.deepEqual(await treeLeaves(), leaves)
        })

        it("leafFreshness is per leaf", async function () {
            await update(200n, 2n, 10n); leaves[2] = 200n
            const { isStale } = await update(300n, 3n, 1n); leaves[3] = 300n
            assert.equal(isStale, false)
            assert.deepEqual(await treeLeaves(), leaves)
        })

        it("a stale value can go in a sync tree", async function () {
            await update(200n, 2n, 10n)
            await update(999n, 2n, 5n)
            const gigaBridge = new GigaBridge(publicClient, alice, gigaBridgeContract.address)
            const { txHash } = await gigaBridge.syncTree.write.createNew([100n, 101n, 999n], [0n, 1n, 2n])
            await gigaBridge.syncTree.pinned.pinTx(txHash)
            assert.deepEqual(gigaBridge.syncTree.pinned.leaves, [100n, 101n, 999n])
        })
    })

    describe("the root a stale leaf makes", async function () {
        it("stays a GIGA_ROOT when the giga tree had that root before", async function () {
            // leaf 2 gets A, then B. Then A arrives again with a lower leafFreshness: the root in between is the root A had
            const { returnedRoot: rootWithA } = await update(500n, 2n, 5n)
            await update(600n, 2n, 10n)
            const { newRoots } = await update(500n, 2n, 3n)
            assert.equal(newRoots[0], rootWithA)
            assert.deepEqual((await gigaBridgeContract.read.rootHistory([rootWithA])).slice(0, 2), [RootType.GIGA_ROOT, 8n])
        })

        it("is the current root when the stale value is the value the leaf has now", async function () {
            const { returnedRoot: rootBefore } = await update(200n, 2n, 10n); leaves[2] = 200n
            const { returnedRoot, newRoots, isStale } = await update(200n, 2n, 1n)
            assert.equal(isStale, true)
            assert.equal(returnedRoot, rootBefore)
            assert.deepEqual(newRoots, [rootBefore, rootBefore])
            assert.deepEqual((await gigaBridgeContract.read.rootHistory([rootBefore])).slice(0, 2), [RootType.GIGA_ROOT, 8n])
            assert.deepEqual(await treeLeaves(), leaves)
        })

        it("becomes a GIGA_ROOT when the giga tree reaches it later", async function () {
            await update(200n, 2n, 10n)
            const { newRoots } = await update(999n, 2n, 5n)
            assert.deepEqual((await gigaBridgeContract.read.rootHistory([newRoots[0]])).slice(0, 2), [RootType.SYNC_ROOT, 8n])
            // now 999 really becomes the leaf, the tree is the one it was in between
            const { returnedRoot } = await update(999n, 2n, 11n)
            assert.equal(returnedRoot, newRoots[0])
            assert.deepEqual((await gigaBridgeContract.read.rootHistory([newRoots[0]])).slice(0, 2), [RootType.GIGA_ROOT, 8n])
        })
    })

    describe("the updater", async function () {
        it("is the only one that can update, also with a stale value", async function () {
            await update(200n, 2n, 10n)
            await viem.assertions.revertWith(gigaBridgeContract.write.updateLeaf([999n, 2n, 5n], { account: bob.account }), NOT_UPDATER)
            await viem.assertions.revertWith(gigaBridgeContract.write.updateLeaf([999n, 2n, 50n], { account: bob.account }), NOT_UPDATER)
            assert.equal(await gigaBridgeContract.read.leafHistory([2n, 999n]), false)
        })

        it("a new updater that is given the leafFreshness the leaf already has goes on from there", async function () {
            await update(200n, 2n, 10n); leaves[2] = 200n
            await gigaBridgeContract.write.setUpdaterOfLeafIndex([2n, bob.account.address, 10n])
            await gigaBridgeContract.write.updateLeaf([700n, 2n, 3n], { account: bob.account }) // stale
            assert.deepEqual(await treeLeaves(), leaves)
            await gigaBridgeContract.write.updateLeaf([701n, 2n, 10n], { account: bob.account }); leaves[2] = 701n
            assert.deepEqual(await treeLeaves(), leaves)
        })
    })

    describe("gigabridge-js", async function () {
        it("gigaTree.write.updateLeaf with a stale leafFreshness returns the current root and syncs to the current tree", async function () {
            const gigaBridge = new GigaBridge(publicClient, alice, gigaBridgeContract.address)
            const { root: rootBefore } = await gigaBridge.gigaTree.write.updateLeaf(200n, 2n, 10n); leaves[2] = 200n

            const { root, treeSize, tree } = await gigaBridge.gigaTree.write.updateLeaf(999n, 2n, 5n)

            assert.equal(root, rootBefore, "js returned the root with the stale leaf in it")
            assert.equal(root, await gigaBridgeContract.read.gigaRoot())
            assert.equal(treeSize, 8n)
            assert.deepEqual(tree?.leaves, leaves, "the tree js synced is not the giga tree")
            assert.deepEqual(gigaBridge.gigaTree.cache.leaves, leaves, "the cache holds the stale leaf")
        })

        it("syncs over events and pins around a stale tx", async function () {
            const { returnedRoot: rootBefore } = await update(200n, 2n, 10n); leaves[2] = 200n
            const { txHash, newRoots } = await update(999n, 2n, 5n)

            const overEvents = new GigaBridge(publicClient, alice, gigaBridgeContract.address)
            await overEvents.gigaTree.cache.sync({ fullNodeMode: false, eventChunkSize: 2n })
            assert.deepEqual(overEvents.gigaTree.pinned.leaves, leaves, "event sync kept the stale leaf")
            assert.equal(overEvents.gigaTree.pinned.root, rootBefore)

            const byTx = new GigaBridge(publicClient, alice, gigaBridgeContract.address)
            await byTx.gigaTree.pinned.pinTx(txHash, { fullNodeMode: false, eventChunkSize: 2n })
            assert.deepEqual(byTx.gigaTree.pinned.leaves, leaves, "pinTx on the stale tx kept the stale leaf")

            // the root with the stale leaf in it can still be pinned, ex to make a proof against that SYNC_ROOT
            const byStaleRoot = new GigaBridge(publicClient, alice, gigaBridgeContract.address)
            await byStaleRoot.gigaTree.pinned.pinRoot(newRoots[0], { fullNodeMode: false, eventChunkSize: 2n })
            const withStale = [...leaves]; withStale[2] = 999n
            assert.deepEqual(byStaleRoot.gigaTree.pinned.leaves, withStale, "pin on the stale root does not hold the stale leaf")
        })
    })

    it("gas: a stale update costs about the update twice", async function () {
        const rows: { leaves: number, inTree: bigint, stale: bigint }[] = []
        for (const amountLeaves of [16, 256]) {
            const { deployed } = await deploy(amountLeaves)
            const gigaIndex = BigInt(amountLeaves / 2 + 1)
            const gasOf = async (args: [bigint, bigint, bigint]) => (await publicClient.waitForTransactionReceipt({ hash: await deployed.write.updateLeaf(args) })).gasUsed
            await gasOf([5000n, gigaIndex, 10n]) // warm the slots
            rows.push({ leaves: amountLeaves, inTree: await gasOf([5001n, gigaIndex, 11n]), stale: await gasOf([6000n, gigaIndex, 5n]) })
        }
        console.table(rows)
        for (const row of rows) assert(row.stale > row.inTree && row.stale < row.inTree * 2n, "a stale update should cost more than one update and less than two")
    })
});
