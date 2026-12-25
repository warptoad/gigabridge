// createNewSyncTree: every leaf lands on its own giga index, and the checks on what goes in.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { LeanIMT } from "@zk-kit/lean-imt";
import { poseidon2Hash } from "@zkpassport/poseidon2";

import { GigaBridge } from "../../gigabridge-js/src/GigaBridge.js"
import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

/** IGigaBridge.RootType. `rootHistory` is a mapping, so a root that was never seen reads as NOT_A_ROOT. */
const RootType = { NOT_A_ROOT: 0, GIGA_ROOT: 1, SYNC_ROOT: 2 } as const
const AMOUNT_LEAVES = 16n

/** root of a lean imt with these leaves, made without the GigaBridge class so it can't share its mistakes */
function leanImtRoot(leaves: bigint[]) {
    return new LeanIMT<bigint>((a, b) => poseidon2Hash([a, b]), leaves).root
}

/** leaf i has value i + 100, so a value can never be mistaken for a zero fill */
const valuesOf = (indexes: bigint[]) => indexes.map((index) => index + 100n)

describe("syncTree", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    /** the raw contract, for the reads the GigaBridge class doesn't expose and to get past its checks */
    let gigaBridgeContract: GigaBridgeContractTestType;
    let gigaBridge: GigaBridge;
    let alice: ConnectedWalletClient;

    beforeEach(async () => {
        const fatImt = await viem.deployContract(FatImtContractName)
        const skinnyImt = await viem.deployContract(SkinnyImtContractName)
        const skinnyImtStorage = await viem.deployContract(SkinnyImtStorageContractName)
        const fatImtRead = await viem.deployContract(FatImtReadContractName)
        const skinnyImtRead = await viem.deployContract(SkinnyImtReadContractName)
        gigaBridgeContract = await viem.deployContract(GigaBridgeContractName, [], {
            libraries: {
                [FatImtReadContractName]: fatImtRead.address,
                [SkinnyImtReadContractName]: skinnyImtRead.address,
                [FatImtContractName]: fatImt.address,
                [SkinnyImtContractName]: skinnyImt.address,
                [SkinnyImtStorageContractName]: skinnyImtStorage.address
            }
        });
        [alice] = await viem.getWalletClients() as ConnectedWalletClient[]
        gigaBridge = new GigaBridge(publicClient, alice, gigaBridgeContract.address)
        const owner = alice.account.address
        for (let index = 0n; index < AMOUNT_LEAVES; index++) {
            await gigaBridge.gigaTree.write.insertLeaf(index + 100n, owner, owner)
        }
    })

    describe("every leaf lands on its own giga index", async function () {
        /** builds a sync tree from these giga indexes and checks every leaf sits on its own index, zeros everywhere else */
        async function checkSyncTree(indexes: bigint[]) {
            const expectedLeaves: bigint[] = new Array(Number(indexes[indexes.length - 1]) + 1).fill(0n)
            for (const index of indexes) expectedLeaves[Number(index)] = index + 100n

            const { txHash, root } = await gigaBridge.syncTree.write.createNew(valuesOf(indexes), indexes)
            await gigaBridge.syncTree.pinned.pinTx(txHash)

            assert.deepEqual(gigaBridge.syncTree.pinned.leaves, expectedLeaves, `leaves of [${indexes}] are not on their own index`)
            assert.equal(root, leanImtRoot(expectedLeaves), `onchain sync root of [${indexes}] is not the root of the expected leaves`)
            const [rootType, treeSize] = await gigaBridgeContract.read.rootHistory([root])
            // not always SYNC_ROOT: ex a sync tree of only leaf 0 has the root the giga tree had with 1 leaf, that stays a GIGA_ROOT
            assert.notEqual(rootType, RootType.NOT_A_ROOT, "sync root is not in rootHistory")
            assert.equal(treeSize, BigInt(expectedLeaves.length), "treeSize in rootHistory is not the size of the sync tree")
        }

        it("first index 0, gaps after: [0, 1, 4, 5, 7]", async function () { await checkSyncTree([0n, 1n, 4n, 5n, 7n]) })
        it("first index 0 only: [0]", async function () { await checkSyncTree([0n]) })
        it("first index 1: [1]", async function () { await checkSyncTree([1n]) })
        it("first index 2: [2]", async function () { await checkSyncTree([2n]) })
        it("first index 2, then consecutive: [2, 3, 4]", async function () { await checkSyncTree([2n, 3n, 4n]) })
        it("first index 5, gaps after: [5, 6, 9, 15]", async function () { await checkSyncTree([5n, 6n, 9n, 15n]) })
        it("only the last index: [15]", async function () { await checkSyncTree([15n]) })

        it("every leaf: the sync root is the giga root, and stays a GIGA_ROOT", async function () {
            const indexes = [...Array(Number(AMOUNT_LEAVES)).keys()].map(BigInt)
            const { root } = await gigaBridge.syncTree.write.createNew(valuesOf(indexes), indexes)
            assert.equal(root, await gigaBridgeContract.read.gigaRoot(), "sync tree of every leaf is not the giga tree")
            const [rootType, treeSize] = await gigaBridgeContract.read.rootHistory([root])
            assert.deepEqual([rootType, treeSize], [RootType.GIGA_ROOT, AMOUNT_LEAVES], "a giga root was turned into a sync root")
        })

        it("a tree the giga tree never had is a SYNC_ROOT", async function () {
            const { root } = await gigaBridge.syncTree.write.createNew(valuesOf([1n, 3n]), [1n, 3n])
            const [rootType, treeSize] = await gigaBridgeContract.read.rootHistory([root])
            assert.deepEqual([rootType, treeSize], [RootType.SYNC_ROOT, 4n])
        })
    })

    describe("what createNewSyncTree refuses", async function () {
        /** straight to the contract, so the GigaBridge class is not in the way */
        async function expectNotAscending(indexes: bigint[], leafIndex: bigint, minLeafIndex: bigint) {
            await viem.assertions.revertWithCustomErrorWithArgs(
                gigaBridgeContract.write.createNewSyncTree([valuesOf(indexes), indexes]),
                gigaBridgeContract, "LeafIndexNotAscending", [leafIndex, minLeafIndex]
            )
        }

        it("the same index twice: [3, 3]", async function () { await expectNotAscending([3n, 3n], 3n, 4n) })
        it("the same index twice at the start: [0, 0]", async function () { await expectNotAscending([0n, 0n], 0n, 1n) })
        it("indexes going down: [5, 2]", async function () { await expectNotAscending([5n, 2n], 2n, 6n) })
        it("indexes going down by one: [5, 4]", async function () { await expectNotAscending([5n, 4n], 4n, 6n) })
        it("indexes going down after a gap: [0, 1, 4, 2]", async function () { await expectNotAscending([0n, 1n, 4n, 2n], 2n, 5n) })

        it("more indexes than values", async function () {
            await viem.assertions.revertWithCustomErrorWithArgs(
                gigaBridgeContract.write.createNewSyncTree([[100n], [0n, 1n]]),
                gigaBridgeContract, "LeafsLengthMismatch", [1n, 2n]
            )
        })

        it("more values than indexes", async function () {
            await viem.assertions.revertWithCustomErrorWithArgs(
                gigaBridgeContract.write.createNewSyncTree([[100n, 101n], [0n]]),
                gigaBridgeContract, "LeafsLengthMismatch", [2n, 1n]
            )
        })

        it("a value that was never at that index", async function () {
            await viem.assertions.revertWith(
                gigaBridgeContract.write.createNewSyncTree([[420n], [0n]]),
                "one or more leaf values never existed at provided index."
            )
            // 101n did exist, but at index 1
            await viem.assertions.revertWith(
                gigaBridgeContract.write.createNewSyncTree([[101n], [0n]]),
                "one or more leaf values never existed at provided index."
            )
        })

        it("a refused call leaves nothing behind in the sync tree", async function () {
            await assert.rejects(gigaBridgeContract.write.createNewSyncTree([valuesOf([3n, 3n]), [3n, 3n]]))
            const { txHash } = await gigaBridge.syncTree.write.createNew(valuesOf([2n, 5n]), [2n, 5n])
            await gigaBridge.syncTree.pinned.pinTx(txHash)
            assert.deepEqual(gigaBridge.syncTree.pinned.leaves, [0n, 0n, 102n, 0n, 0n, 105n], "the next sync tree started with leaves of the refused one")
        })
    })

    it("two sync trees in a row do not share leaves", async function () {
        await gigaBridge.syncTree.write.createNew(valuesOf([0n, 1n, 2n, 3n]), [0n, 1n, 2n, 3n])
        const { txHash, root } = await gigaBridge.syncTree.write.createNew(valuesOf([1n]), [1n])
        await gigaBridge.syncTree.pinned.pinTx(txHash)
        assert.deepEqual(gigaBridge.syncTree.pinned.leaves, [0n, 101n])
        assert.equal(root, leanImtRoot([0n, 101n]))
    })
});
