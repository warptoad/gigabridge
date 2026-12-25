// The history root goes along with every giga root and sync root that is bridged, and with every root an adapter hands
// to a receiver. It is always the newest one the adapter knows, also when the root itself is old.
// There is no rollup here, see Adapters.test.ts: `relay` hands a message of the L1 half to the L2 half.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { network } from "hardhat";
import { LeanIMT } from "@zk-kit/lean-imt";
import { poseidon2Hash } from "@zkpassport/poseidon2";
import { Hash, parseEventLogs, stringToHex } from "viem";
import type { ContractReturnType } from "@nomicfoundation/hardhat-viem/types";

import { FatImtContractName, FatImtReadContractName, GigaBridgeContractName, GigaBridgeContractTestType, SkinnyImtContractName, SkinnyImtReadContractName, SkinnyImtStorageContractName } from "../src/index.js";
import type { ConnectedWalletClient } from "../../gigabridge-js/src/types.js";

/** IGigaBridge.RootType. `rootHistory` is a mapping, so a root that was never seen reads as NOT_A_ROOT. */
const RootType = { NOT_A_ROOT: 0, GIGA_ROOT: 1, SYNC_ROOT: 2 } as const
const GIGA_ROOT_DOMAIN = BigInt(stringToHex("GIGA_ROOT"))

/** a root on its way from the L1 half to the L2 half */
type RootMessage = { root: bigint, rootType: number, treeSize: bigint, historyTreeSize: bigint, messageHistoryRoot: bigint, messageHistoryTreeSize: bigint }

describe("the history root over the bridge", async function () {
    //@ts-ignore
    const { viem } = await network.connect();
    const publicClient = await viem.getPublicClient();
    const [alice, relayer] = await viem.getWalletClients() as ConnectedWalletClient[]
    let gigaBridge: GigaBridgeContractTestType;
    let l1Half: ContractReturnType<"MockAdapterL1">;
    let l2Half: ContractReturnType<"MockAdapterL2">;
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
        l1Half = await viem.deployContract("MockAdapterL1", [gigaBridge.address, alice.account.address, relayer.account.address])
        l2Half = await viem.deployContract("MockAdapterL2", [alice.account.address, relayer.account.address])
        await l1Half.write.initialize([l2Half.address])
        await l2Half.write.initialize([l1Half.address])
        l1Adapter = await viem.deployContract("L1Adapter", [gigaBridge.address])
        receiver = await viem.deployContract("MockReceiver")
    })

    const logsOf = async (hash: Hash) => (await publicClient.waitForTransactionReceipt({ hash })).logs

    /** registers a leaf straight at GigaBridge, hands back the giga root after it */
    async function register(gigaLeaf: bigint) {
        await gigaBridge.write.registerNewLeaf([gigaLeaf, alice.account.address, alice.account.address])
        return await gigaBridge.read.gigaRoot()
    }

    /** hands back the root of the sync tree */
    async function createSyncTree(values: bigint[], indexes: bigint[]) {
        const logs = await logsOf(await gigaBridge.write.createNewSyncTree([values, indexes]))
        return parseEventLogs({ abi: gigaBridge.abi, logs, eventName: "RootAddedToHistory" })[0].args.root
    }

    /** `sendRoot` on the L1 half, hands back the message it made for the L2 */
    async function send(root: bigint): Promise<RootMessage> {
        const logs = await logsOf(await l1Half.write.sendRoot([root]))
        return parseEventLogs({ abi: l1Half.abi, logs, eventName: "RootToL2" })[0].args
    }

    /** the relayer plays the rollup. Hands back the events of the L2 half, in order */
    async function relay(message: RootMessage) {
        const { root, rootType, treeSize, historyTreeSize, messageHistoryRoot, messageHistoryTreeSize } = message
        const logs = await logsOf(await l2Half.write.mockRootFromL1([root, rootType, treeSize, historyTreeSize, messageHistoryRoot, messageHistoryTreeSize], { account: relayer.account }))
        return parseEventLogs({ abi: l2Half.abi, logs }).map((event) => ({ name: event.eventName, args: event.args }))
    }

    /** the events the L2 half should emit when the root or the history root of `message` is new */
    const rootReceived = ({ root, rootType, treeSize, historyTreeSize }: RootMessage) =>
        ({ name: "RootReceived", args: { root, rootType, treeSize, historyTreeSize } })
    const historyRootReceived = ({ messageHistoryRoot, messageHistoryTreeSize }: RootMessage) =>
        ({ name: "HistoryRootReceived", args: { historyRoot: messageHistoryRoot, historyTreeSize: messageHistoryTreeSize } })

    // [history root, size]
    const onGigaBridge = async () => [await gigaBridge.read.historyRoot(), await gigaBridge.read.historyTreeSize()]
    const onL2Half = async () => [await l2Half.read.historyRoot(), await l2Half.read.historyTreeSize()]
    const onReceiver = async () => [await receiver.read.latestHistoryRoot(), await receiver.read.latestHistoryTreeSize()]

    describe("from L1 to the L2", async function () {
        it("an old giga root brings the history root of right now", async function () {
            const oldGigaRoot = await register(10n)
            await register(11n)
            await register(12n)

            const message = await send(oldGigaRoot)
            assert.equal(message.historyTreeSize, 1n)
            assert.equal(message.messageHistoryTreeSize, 3n)
            assert.deepEqual([message.messageHistoryRoot, message.messageHistoryTreeSize], await onGigaBridge())

            assert.deepEqual(await relay(message), [historyRootReceived(message), rootReceived(message)])
            assert.deepEqual(await onL2Half(), await onGigaBridge())
        })

        it("only a sync tree was made in between: the L2 still knows which history root is newer", async function () {
            await register(10n)
            const gigaRoot = await register(11n)
            const first = await send(gigaRoot)
            await createSyncTree([11n], [1n])
            const second = await send(gigaRoot)
            assert.equal(second.messageHistoryTreeSize, first.messageHistoryTreeSize + 1n)

            // the rollup delivers the second one first
            assert.deepEqual(await relay(second), [historyRootReceived(second), rootReceived(second)])
            assert.deepEqual(await relay(first), [])
            assert.deepEqual(await onL2Half(), await onGigaBridge())
        })

        it("a late message with a root that is new here: the root goes in, the history root stays", async function () {
            const first = await send(await register(10n))
            const second = await send(await register(11n))
            await relay(second)
            assert.deepEqual(await relay(first), [rootReceived(first)])
            assert.deepEqual(await onL2Half(), await onGigaBridge())
        })

        it("a root that is known already can bring a newer history root, the same message again changes nothing", async function () {
            const gigaRoot = await register(10n)
            await relay(await send(gigaRoot))
            await register(11n)

            const message = await send(gigaRoot)
            assert.deepEqual(await relay(message), [historyRootReceived(message)])
            assert.deepEqual(await relay(message), [])
        })

        it("a giga root that was never sent can be proven on the L2, against its history root", async function () {
            const gigaRoots: bigint[] = []
            for (let i = 0n; i < 6n; i++) gigaRoots.push(await register(10n + i))
            await relay(await send(gigaRoots[5]))
            const notSent = gigaRoots[2] // the giga root at 3 leaves
            assert.deepEqual(await l2Half.read.rootHistory([notSent]), [RootType.NOT_A_ROOT, 0n, 0n])

            // what an sdk does: build the history tree from the events on L1
            const events = await gigaBridge.getEvents.RootAddedToHistory({}, { fromBlock: 0n })
            const leaves = events.map((event) => poseidon2Hash([event.args.root!, event.args.treeSize! - 1n, GIGA_ROOT_DOMAIN]))
            const historyTree = new LeanIMT<bigint>((a, b) => poseidon2Hash([a, b]), leaves)
            const proof = historyTree.generateProof(2)
            assert.equal(proof.leaf, poseidon2Hash([notSent, 2n, GIGA_ROOT_DOMAIN]))
            assert.equal(historyTree.verifyProof(proof), true)
            assert.equal(proof.root, await l2Half.read.historyRoot())
        })
    })

    describe("from an adapter to a receiver", async function () {
        it("pushGigaRoot on the L2 hands out the newest history root, also with an old giga root", async function () {
            const oldGigaRoot = await register(10n)
            const first = await send(oldGigaRoot)
            await relay(await send(await register(11n)))
            await relay(first)

            await l2Half.write.pushGigaRoot([receiver.address, oldGigaRoot])
            assert.equal(await receiver.read.gigaRootHistoryTreeSize(), 1n)
            assert.deepEqual(await onReceiver(), await onGigaBridge())
        })

        it("pushSyncRoot on the L2 does too", async function () {
            await register(10n)
            await register(11n)
            const syncRoot = await createSyncTree([11n], [1n])
            await register(12n)
            await relay(await send(syncRoot))

            await l2Half.write.pushSyncRoot([receiver.address, syncRoot])
            assert.equal(await receiver.read.syncRootHistoryTreeSize(), 3n)
            assert.deepEqual(await onReceiver(), await onGigaBridge())
        })

        it("L1Adapter always has the one of right now", async function () {
            await register(10n)
            const oldGigaRoot = await register(11n)
            const syncRoot = await createSyncTree([11n], [1n])

            await l1Adapter.write.pushGigaRoot([receiver.address, oldGigaRoot])
            assert.equal(await receiver.read.gigaRootHistoryTreeSize(), 2n)
            assert.deepEqual(await onReceiver(), await onGigaBridge())

            await register(12n)
            await l1Adapter.write.pushSyncRoot([receiver.address, syncRoot])
            assert.equal(await receiver.read.syncRootHistoryTreeSize(), 3n)
            assert.deepEqual(await onReceiver(), await onGigaBridge())
            assert.deepEqual([await l1Adapter.read.historyRoot(), await l1Adapter.read.historyTreeSize()], await onGigaBridge())
        })
    })
})
