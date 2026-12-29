// `historyTree` of the GigaBridge class in gigabridge-js: syncing it, pinning an old historyRoot and making a proof with it.
// What the contract puts in the tree is in HistoryTree.test.ts
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { poseidon2Hash } from "@zkpassport/poseidon2";
import { stringToHex } from "viem";

import { GigaBridge } from "../../gigabridge-js/src/GigaBridge.js"
import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

const GIGA_ROOT_DOMAIN = BigInt(stringToHex("GIGA_ROOT"))

describe("historyTree in gigabridge-js", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [alice] = await viem.getWalletClients() as ConnectedWalletClient[]
    const aliceAddress = alice.account.address
    let gigaBridgeContract: GigaBridgeContractTestType;
    let gigaBridge: GigaBridge;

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
        gigaBridge = new GigaBridge(publicClient, alice, gigaBridgeContract.address)
        await gigaBridge.init()
    })

    /** alice registers a leaf, she is its updater too */
    const register = async (gigaLeaf: bigint) => await gigaBridge.gigaTree.write.insertLeaf(gigaLeaf, aliceAddress, aliceAddress)

    /** the leaves of the history tree, straight from the contract */
    async function onchainLeaves() {
        const [historyTreeId, size] = await Promise.all([gigaBridgeContract.read.historyTreeId(), gigaBridgeContract.read.historyTreeSize()])
        return await gigaBridgeContract.read.getSkinnyLeaves([historyTreeId, 0n, size]) as bigint[]
    }

    it("is empty at the start, also after a sync", async function () {
        assert.equal(BigInt(gigaBridge.historyTree.id), await gigaBridgeContract.read.historyTreeId())
        assert.equal(gigaBridge.historyTree.cache.size, 0)
        assert.equal((await gigaBridge.historyTree.cache.sync()).size, 0)
    })

    // storage reads the leaves with eth_call, events scans NewLeaf
    for (const fullNodeMode of [true, false]) {
        describe(fullNodeMode ? "from storage" : "from events", async function () {
            it("cache.sync follows the contract, the pin comes along", async function () {
                await register(100n)
                await register(101n)
                const firstSync = await gigaBridge.historyTree.cache.sync({ fullNodeMode })
                assert.deepEqual(firstSync.leaves, await onchainLeaves())

                // on top of the first sync: a giga root, 2 roots of a stale update and a sync root
                await gigaBridge.gigaTree.write.updateLeaf(200n, 0n, 5n)
                await gigaBridge.gigaTree.write.updateLeaf(999n, 0n, 1n)
                await gigaBridge.syncTree.write.createNew([999n], [0n])
                await gigaBridge.historyTree.cache.sync({ fullNodeMode })
                assert.equal(gigaBridge.historyTree.cache.size, 6)
                assert.deepEqual(gigaBridge.historyTree.cache.leaves, await onchainLeaves())
                assert.equal(gigaBridge.historyTree.cache.root, await gigaBridgeContract.read.historyRoot())
                assert.equal(gigaBridge.historyTree.pinned.root, gigaBridge.historyTree.cache.root)
                assert.equal(firstSync.size, 2)
            })

            it("pinRoot goes back to an old historyRoot and stays there, pinned.sync goes to the newest again", async function () {
                await register(100n)
                await register(101n)
                const oldLeaves = await onchainLeaves()
                const oldHistoryRoot = await gigaBridgeContract.read.historyRoot()
                await register(102n)
                await register(103n)

                await gigaBridge.historyTree.pinned.pinRoot(oldHistoryRoot, { fullNodeMode })
                assert.equal(gigaBridge.historyTree.pinned.root, oldHistoryRoot)
                assert.deepEqual(gigaBridge.historyTree.pinned.leaves, oldLeaves)

                await gigaBridge.historyTree.cache.sync({ fullNodeMode })
                assert.equal(gigaBridge.historyTree.cache.size, 4)
                assert.equal(gigaBridge.historyTree.pinned.root, oldHistoryRoot)

                await gigaBridge.historyTree.pinned.sync({ fullNodeMode })
                assert.equal(gigaBridge.historyTree.pinned.root, await gigaBridgeContract.read.historyRoot())
            })

            it("pinTx takes the last history root of any tx that made a root", async function () {
                await register(100n)
                await gigaBridge.gigaTree.write.updateLeaf(200n, 0n, 5n)
                const { txHash: staleTx } = await gigaBridge.gigaTree.write.updateLeaf(999n, 0n, 1n)
                const rootAfterStale = await gigaBridgeContract.read.historyRoot()
                const { txHash: syncTreeTx } = await gigaBridge.syncTree.write.createNew([999n], [0n])
                const rootAfterSyncTree = await gigaBridgeContract.read.historyRoot()
                await register(101n)

                await gigaBridge.historyTree.pinned.pinTx(staleTx, { fullNodeMode })
                assert.equal(gigaBridge.historyTree.pinned.root, rootAfterStale)
                await gigaBridge.historyTree.pinned.pinTx(syncTreeTx, { fullNodeMode })
                assert.equal(gigaBridge.historyTree.pinned.root, rootAfterSyncTree)
            })
        })
    }

    it("proves an old giga root against an old historyRoot, like in the readme", async function () {
        await register(100n)
        const { root: gigaRoot } = await register(101n)
        await register(102n)
        const historyRoot = await gigaBridgeContract.read.historyRoot() // the one an L2 has
        await register(103n)

        const [, treeSize, historyTreeSize] = await gigaBridgeContract.read.rootHistory([gigaRoot])
        await gigaBridge.historyTree.pinned.pinRoot(historyRoot)
        const proof = gigaBridge.historyTree.pinned.generateProof(Number(historyTreeSize) - 1)

        assert.equal(proof.leaf, poseidon2Hash([gigaRoot, treeSize - 1n, GIGA_ROOT_DOMAIN]))
        assert.equal(proof.root, historyRoot)
        assert.equal(gigaBridge.historyTree.pinned.verifyProof(proof), true)
    })

    it("a history root that never existed throws", async function () {
        await register(100n)
        await assert.rejects(gigaBridge.historyTree.pinned.pinRoot(123n), /never found/)
    })
})
