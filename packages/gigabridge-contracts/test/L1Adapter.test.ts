// L1Adapter: the adapter for contracts that live on L1. GigaBridge is on the same chain, so every function is one
// call and nothing is relayed.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { Address, getAddress, Hash, Log, parseEventLogs, zeroAddress } from "viem";
import type { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

/** IGigaBridge.RootType. `rootHistory` is a mapping, so a root that was never seen reads as NOT_A_ROOT. */
const RootType = { NOT_A_ROOT: 0, GIGA_ROOT: 1, SYNC_ROOT: 2 } as const

describe("L1Adapter", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [, owner, updater, stranger] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridge: GigaBridgeContractTestType;
    let l1Adapter: ContractReturnType<"L1Adapter">;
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
        l1Adapter = await viem.deployContract("L1Adapter", [gigaBridge.address])
        receiver = await viem.deployContract("MockReceiver")
    })

    const receiptOf = async (hash: Hash) => await publicClient.waitForTransactionReceipt({ hash })
    const sameAddress = (actual: Address, expected: Address, message?: string) => assert.equal(getAddress(actual), getAddress(expected), message)

    /** registers a leaf at the adapter and hands back its giga index */
    async function register() {
        const { logs } = await receiptOf(await l1Adapter.write.register([owner.account.address, updater.account.address, zeroAddress]))
        // GigaBridge emits a LeafRegistered too, so only take the one of the adapter
        const adapterLogs = logs.filter((log: Log) => getAddress(log.address) === getAddress(l1Adapter.address))
        return parseEventLogs({ abi: l1Adapter.abi, logs: adapterLogs, eventName: "LeafRegistered" })[0].args.gigaIndex
    }

    /** `updateLeaf` as the updater, hands back every root the giga tree had in that tx */
    async function update(gigaLeaf: bigint, gigaIndex: bigint, leafFreshness: bigint) {
        const { logs } = await receiptOf(await l1Adapter.write.updateLeaf([gigaLeaf, gigaIndex, leafFreshness], { account: updater.account }))
        // the history tree emits a NewRoot too
        const gigaTreeId = await gigaBridge.read.gigaTreeId()
        return parseEventLogs({ abi: gigaBridge.abi, logs, eventName: "NewRoot" }).filter((event) => event.args.treeId === gigaTreeId).map((event) => event.args.root)
    }

    /** the value the giga tree has at `gigaIndex` */
    async function leafAt(gigaIndex: bigint) {
        return (await gigaBridge.read.getFatLeaves([await gigaBridge.read.gigaTreeId(), gigaIndex, gigaIndex + 1n]))[0]
    }

    describe("updateLeaf", async function () {
        it("the updater puts its giga leaf in the giga tree, in the same tx", async function () {
            const gigaIndex = await register()
            await update(5n, gigaIndex, 7n)
            assert.equal(await leafAt(gigaIndex), 5n)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 7n, "the leafFreshness of the caller did not reach GigaBridge")
        })

        it("nobody else can, also not the owner", async function () {
            const gigaIndex = await register()
            await viem.assertions.revertWithCustomErrorWithArgs(
                l1Adapter.write.updateLeaf([5n, gigaIndex, 7n], { account: stranger.account }),
                l1Adapter, "OnlyUpdater", [gigaIndex, getAddress(stranger.account.address)]
            )
            await viem.assertions.revertWithCustomError(l1Adapter.write.updateLeaf([5n, gigaIndex, 7n], { account: owner.account }), l1Adapter, "OnlyUpdater")
            assert.equal(await leafAt(gigaIndex), 0n)
        })

        it("a lower leafFreshness is stale: the leaf stays, the old value is only in leafHistory", async function () {
            const gigaIndex = await register()
            await update(5n, gigaIndex, 7n)
            await update(6n, gigaIndex, 9n)
            await update(4n, gigaIndex, 8n) // stale, does not revert
            assert.equal(await leafAt(gigaIndex), 6n)
            assert.equal(await gigaBridge.read.leafFreshness([gigaIndex]), 9n)
            assert.equal(await gigaBridge.read.leafHistory([gigaIndex, 4n]), true)
        })

        it("refuses ETH, there is no message to pay for on L1", async function () {
            const gigaIndex = await register()
            await viem.assertions.revertWithCustomError(l1Adapter.write.updateLeaf([5n, gigaIndex, 7n], { account: updater.account, value: 1n }), l1Adapter, "NoFeeOnL1")
        })

        it("only the owner sets another updater", async function () {
            const gigaIndex = await register()
            await viem.assertions.revertWithCustomError(l1Adapter.write.setUpdater([gigaIndex, stranger.account.address, 0n], { account: stranger.account }), l1Adapter, "OnlyOwner")
            await l1Adapter.write.setUpdater([gigaIndex, stranger.account.address, 0n], { account: owner.account })
            await viem.assertions.revertWithCustomError(l1Adapter.write.updateLeaf([5n, gigaIndex, 7n], { account: updater.account }), l1Adapter, "OnlyUpdater")
            await l1Adapter.write.updateLeaf([5n, gigaIndex, 7n], { account: stranger.account })
            assert.equal(await leafAt(gigaIndex), 5n)
        })
    })

    describe("roots", async function () {
        it("rootHistory is the one of GigaBridge", async function () {
            const gigaIndex = await register()
            const [gigaRoot] = await update(5n, gigaIndex, 7n)
            assert.deepEqual((await l1Adapter.read.rootHistory([gigaRoot])).slice(0, 2), [RootType.GIGA_ROOT, 1n])
            assert.deepEqual(await l1Adapter.read.rootHistory([gigaRoot]), await gigaBridge.read.rootHistory([gigaRoot]))
            assert.deepEqual(await l1Adapter.read.rootHistory([123n]), [RootType.NOT_A_ROOT, 0n, 0n])
        })

        it("pushGigaRoot hands out the current giga root and one the tree had before", async function () {
            const gigaIndex = await register()
            const [oldGigaRoot] = await update(5n, gigaIndex, 7n)
            const [gigaRoot] = await update(6n, gigaIndex, 8n)

            await l1Adapter.write.pushGigaRoot([receiver.address, gigaRoot], { account: stranger.account })
            assert.deepEqual([await receiver.read.gigaRoot(), await receiver.read.gigaRootTreeSize()], [gigaRoot, 1n])
            sameAddress(await receiver.read.gigaRootAdapter(), l1Adapter.address)

            await l1Adapter.write.pushGigaRoot([receiver.address, oldGigaRoot])
            assert.equal(await receiver.read.gigaRoot(), oldGigaRoot)
        })

        it("each push function only hands out its own type of root", async function () {
            const gigaIndex = await register()
            await update(6n, gigaIndex, 9n)
            // a stale giga leaf makes 2 roots: the one with the stale leaf is a SYNC_ROOT, then the current GIGA_ROOT again
            const [syncRoot, gigaRoot] = await update(4n, gigaIndex, 8n)
            assert.deepEqual((await l1Adapter.read.rootHistory([syncRoot])).slice(0, 2), [RootType.SYNC_ROOT, 1n])

            await viem.assertions.revertWithCustomErrorWithArgs(l1Adapter.write.pushGigaRoot([receiver.address, syncRoot]), l1Adapter, "UnknownGigaRoot", [syncRoot])
            await viem.assertions.revertWithCustomErrorWithArgs(l1Adapter.write.pushSyncRoot([receiver.address, gigaRoot]), l1Adapter, "UnknownSyncRoot", [gigaRoot])

            await l1Adapter.write.pushSyncRoot([receiver.address, syncRoot], { account: stranger.account })
            assert.deepEqual([await receiver.read.syncRoot(), await receiver.read.syncRootTreeSize()], [syncRoot, 1n])
            sameAddress(await receiver.read.syncRootAdapter(), l1Adapter.address)
            assert.equal(await receiver.read.gigaRoot(), 0n, "a sync root went in through receiveGigaRoot")
        })

        it("pushSyncRoot hands out a root from createNewSyncTree", async function () {
            for (let i = 0n; i < 4n; i++) await update(10n + i, await register(), 1n)
            const { logs } = await receiptOf(await gigaBridge.write.createNewSyncTree([[11n, 13n], [1n, 3n]]))
            // the history tree emits a NewRoot too. The last one of the sync tree is its reset, that one has size 0
            const syncTreeId = await gigaBridge.read.syncTreeId()
            const syncRoot = parseEventLogs({ abi: gigaBridge.abi, logs, eventName: "NewRoot" }).filter((event) => event.args.treeId === syncTreeId && event.args.size !== 0n).at(-1)!.args.root

            await l1Adapter.write.pushSyncRoot([receiver.address, syncRoot])
            assert.deepEqual([await receiver.read.syncRoot(), await receiver.read.syncRootTreeSize()], [syncRoot, 4n])
        })

        it("a root GigaBridge never had is refused by both", async function () {
            await viem.assertions.revertWithCustomError(l1Adapter.write.pushGigaRoot([receiver.address, 123n]), l1Adapter, "UnknownGigaRoot")
            await viem.assertions.revertWithCustomError(l1Adapter.write.pushSyncRoot([receiver.address, 123n]), l1Adapter, "UnknownSyncRoot")
        })

        it("a contract without receiveSyncRoot can not be handed a sync root", async function () {
            const gigaRootOnly = await viem.deployContract("MockGigaRootOnlyReceiver")
            const gigaIndex = await register()
            await update(6n, gigaIndex, 9n)
            const [syncRoot, gigaRoot] = await update(4n, gigaIndex, 8n)

            await assert.rejects(l1Adapter.write.pushSyncRoot([gigaRootOnly.address, syncRoot]))
            await l1Adapter.write.pushGigaRoot([gigaRootOnly.address, gigaRoot])
            assert.equal(await gigaRootOnly.read.gigaRoot(), gigaRoot)
        })
    })

    describe("sendMessage", async function () {
        it("the receiver gets it in the same tx, with who sent it", async function () {
            await l1Adapter.write.sendMessage([receiver.address, "0xbeef"], { account: stranger.account })
            sameAddress(await receiver.read.l1Sender(), stranger.account.address)
            sameAddress(await receiver.read.messageAdapter(), l1Adapter.address)
            assert.equal(await receiver.read.data(), "0xbeef")
        })

        it("refuses ETH", async function () {
            await viem.assertions.revertWithCustomError(l1Adapter.write.sendMessage([receiver.address, "0xbeef"], { value: 1n }), l1Adapter, "NoFeeOnL1")
        })
    })
});
