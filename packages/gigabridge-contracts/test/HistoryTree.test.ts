// The history tree of GigaBridge: every giga root and sync root that goes in rootHistory is a leaf in there,
// h(root, treeSize - 1, "GIGA_ROOT" or "SYNC_ROOT").
// Every test keeps its own model of what should be in the tree, written from the rules and not from the contract.
// After every tx the events, the leaves, the size and the root of the contract have to match it.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { LeanIMT } from "@zk-kit/lean-imt";
import { poseidon2Hash } from "@zkpassport/poseidon2";
import { Hash, parseEventLogs, stringToHex } from "viem";

import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

/** IGigaBridge.RootType */
const RootType = { NOT_A_ROOT: 0, GIGA_ROOT: 1, SYNC_ROOT: 2 } as const
const GIGA_ROOT_DOMAIN = BigInt(stringToHex("GIGA_ROOT"))
const SYNC_ROOT_DOMAIN = BigInt(stringToHex("SYNC_ROOT"))

/** a root that went in the history tree */
type HistoryEntry = { root: bigint, rootType: number, treeSize: bigint }

/** root of a lean imt with these leaves */
function leanImtRoot(leaves: bigint[]) {
    return new LeanIMT<bigint>((a, b) => poseidon2Hash([a, b]), leaves).root
}

function hashHistoryLeaf({ root, rootType, treeSize }: HistoryEntry) {
    return poseidon2Hash([root, treeSize - 1n, rootType === RootType.GIGA_ROOT ? GIGA_ROOT_DOMAIN : SYNC_ROOT_DOMAIN])
}

describe("historyTree", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [alice] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridge: GigaBridgeContractTestType;

    // the model
    let gigaLeaves: bigint[];
    let leafFreshness: bigint[];
    let history: HistoryEntry[];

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
        gigaLeaves = []
        leafFreshness = []
        history = []
    })

    /** adds the root of a tree with these leaves to the model. A sync root that is a giga root already adds nothing */
    function expectRoot(leaves: bigint[], rootType: number) {
        const root = leanImtRoot(leaves)
        const isGigaRoot = history.some((entry) => entry.root === root && entry.rootType === RootType.GIGA_ROOT)
        if (rootType === RootType.SYNC_ROOT && isGigaRoot) return
        history.push({ root, rootType, treeSize: BigInt(leaves.length) })
    }

    /** checks the contract against the model. `sizeBefore` is the size the history tree had before this tx */
    async function checkHistoryTree(hash: Hash, sizeBefore: number) {
        const { logs } = await publicClient.waitForTransactionReceipt({ hash })
        const events = parseEventLogs({ abi: gigaBridge.abi, logs, eventName: "RootAddedToHistory" }).map((event) => event.args)
        assert.deepEqual(events, history.slice(sizeBefore).map((entry, i) => ({ ...entry, historyTreeSize: BigInt(sizeBefore + i + 1) })))

        const leaves = history.map(hashHistoryLeaf)
        assert.equal(await gigaBridge.read.historyTreeSize(), BigInt(leaves.length))
        assert.equal(await gigaBridge.read.historyRoot(), leanImtRoot(leaves))
        assert.deepEqual(await gigaBridge.read.getSkinnyLeaves([await gigaBridge.read.historyTreeId(), 0n, BigInt(leaves.length)]), leaves)
    }

    /** alice registers a leaf, she is its updater too */
    async function register(gigaLeaf: bigint) {
        const sizeBefore = history.length
        gigaLeaves.push(gigaLeaf)
        leafFreshness.push(0n)
        expectRoot(gigaLeaves, RootType.GIGA_ROOT)
        await checkHistoryTree(await gigaBridge.write.registerNewLeaf([gigaLeaf, alice.account.address, alice.account.address]), sizeBefore)
    }

    async function update(gigaLeaf: bigint, gigaIndex: number, freshness: bigint) {
        const sizeBefore = history.length
        if (freshness < leafFreshness[gigaIndex]) {
            // stale: the root with the stale leaf in it is a sync root, then the current giga root goes in again
            expectRoot(gigaLeaves.with(gigaIndex, gigaLeaf), RootType.SYNC_ROOT)
        } else {
            gigaLeaves[gigaIndex] = gigaLeaf
            leafFreshness[gigaIndex] = freshness
        }
        expectRoot(gigaLeaves, RootType.GIGA_ROOT)
        await checkHistoryTree(await gigaBridge.write.updateLeaf([gigaLeaf, BigInt(gigaIndex), freshness]), sizeBefore)
    }

    async function createSyncTree(values: bigint[], indexes: number[]) {
        const sizeBefore = history.length
        const leaves: bigint[] = new Array(indexes.at(-1)! + 1).fill(0n)
        indexes.forEach((gigaIndex, i) => { leaves[gigaIndex] = values[i] })
        expectRoot(leaves, RootType.SYNC_ROOT)
        await checkHistoryTree(await gigaBridge.write.createNewSyncTree([values, indexes.map(BigInt)]), sizeBefore)
    }

    describe("what goes in", async function () {
        it("starts empty", async function () {
            assert.equal(await gigaBridge.read.historyRoot(), 0n)
            assert.equal(await gigaBridge.read.historyTreeSize(), 0n)
        })

        it("every new giga root and sync root, a stale update adds 2", async function () {
            await register(100n)
            await register(101n)
            await register(102n)
            await update(200n, 1, 5n)
            await update(999n, 1, 3n) // stale
            await createSyncTree([999n], [1])
            const { GIGA_ROOT, SYNC_ROOT } = RootType
            assert.deepEqual(history.map((entry) => entry.rootType), [GIGA_ROOT, GIGA_ROOT, GIGA_ROOT, GIGA_ROOT, SYNC_ROOT, GIGA_ROOT, SYNC_ROOT])
        })

        it("a giga root the tree had before goes in again: A -> B -> A gives 3 leaves", async function () {
            await register(100n)
            await update(200n, 0, 0n)
            await update(100n, 0, 0n)
            assert.equal(history.length, 3)
            assert.deepEqual(history[2], history[0])
        })

        it("a sync tree with the leaves of an old giga root adds nothing", async function () {
            await register(100n)
            await register(101n)
            await register(102n)
            const oldGigaRoot = leanImtRoot([100n, 101n])
            const before = await gigaBridge.read.rootHistory([oldGigaRoot])

            await createSyncTree([100n, 101n], [0, 1])

            assert.equal(history.length, 3)
            assert.deepEqual(await gigaBridge.read.rootHistory([oldGigaRoot]), before)
        })

        it("the same sync root made twice goes in twice", async function () {
            await register(100n)
            await register(101n)
            await createSyncTree([101n], [1])
            await createSyncTree([101n], [1])
            assert.equal(history.length, 4)
        })

        it("a sync root that becomes a giga root goes in again, as a giga root", async function () {
            await register(100n)
            await register(101n)
            await createSyncTree([101n], [1]) // leaves [0, 101]
            await update(0n, 0, 0n) // the giga tree has the same leaves now
            assert.equal(history[3].root, history[2].root)
            assert.deepEqual([history[2].rootType, history[3].rootType], [RootType.SYNC_ROOT, RootType.GIGA_ROOT])
            assert.notEqual(hashHistoryLeaf(history[2]), hashHistoryLeaf(history[3]))
        })

        it("a sync tree without leaves reverts", async function () {
            await register(100n)
            await viem.assertions.revertWithCustomError(gigaBridge.write.createNewSyncTree([[], []]), gigaBridge, "EmptySyncTree")
            assert.equal(await gigaBridge.read.historyTreeSize(), 1n)
        })

        it("120 random calls", async function () {
            // always the same calls, so a failure can be run again
            let seed = 7
            const random = (max: number) => {
                seed = (seed * 1103515245 + 12345) % 2147483648
                return seed % max
            }
            // small values and leafFreshness on purpose: the same roots come back often, and many updates are stale
            const leafHistory: bigint[][] = []
            for (let call = 0; call < 120; call++) {
                const kind = gigaLeaves.length === 0 ? 0 : random(4)
                if (kind === 0) {
                    const gigaLeaf = BigInt(random(5))
                    await register(gigaLeaf)
                    leafHistory.push([gigaLeaf])
                } else if (kind === 1) {
                    const indexes = gigaLeaves.map((_, gigaIndex) => gigaIndex).filter(() => random(2) === 1)
                    if (indexes.length === 0) indexes.push(random(gigaLeaves.length))
                    await createSyncTree(indexes.map((gigaIndex) => leafHistory[gigaIndex][random(leafHistory[gigaIndex].length)]), indexes)
                } else {
                    const gigaIndex = random(gigaLeaves.length)
                    const gigaLeaf = BigInt(random(5))
                    await update(gigaLeaf, gigaIndex, BigInt(random(4)))
                    leafHistory[gigaIndex].push(gigaLeaf)
                }
            }
            assert.ok(history.length > 100)
        })
    })

    describe("reading it", async function () {
        it("the skinny readers work with historyTreeId, and still with syncTreeId", async function () {
            await register(100n)
            await register(101n)
            const [syncTreeId, historyTreeId] = await Promise.all([gigaBridge.read.syncTreeId(), gigaBridge.read.historyTreeId()])
            assert.equal(await gigaBridge.read.getSkinnyRoot([historyTreeId]), await gigaBridge.read.historyRoot())
            assert.equal(await gigaBridge.read.getSkinnySize([historyTreeId]), 2n)
            assert.equal(await gigaBridge.read.getSkinnyDepth([historyTreeId]), 1n)
            // the sync tree is reset after every tx
            assert.equal(await gigaBridge.read.getSkinnySize([syncTreeId]), 0n)
        })

        it("a reader refuses the id of a tree it can not read", async function () {
            await register(100n)
            const [gigaTreeId, syncTreeId, historyTreeId] = await Promise.all([gigaBridge.read.gigaTreeId(), gigaBridge.read.syncTreeId(), gigaBridge.read.historyTreeId()])
            assert.equal(new Set([gigaTreeId, syncTreeId, historyTreeId]).size, 3)
            // the sync tree does not store its leaves
            for (const treeId of [gigaTreeId, syncTreeId, 12345n]) {
                await viem.assertions.revertWithCustomError(gigaBridge.read.getSkinnyLeaves([treeId, 0n, 0n]), gigaBridge, "UnknownTreeId")
            }
            await viem.assertions.revertWithCustomError(gigaBridge.read.getSkinnyRoot([gigaTreeId]), gigaBridge, "UnknownTreeId")
            await viem.assertions.revertWithCustomError(gigaBridge.read.getFatRoot([historyTreeId]), gigaBridge, "UnknownTreeId")
        })
    })
})
