// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaAdapter} from "./interfaces/IGigaAdapter.sol";
import {IGigaRootReceiver} from "./interfaces/IGigaRootReceiver.sol";
import {ISyncRootReceiver} from "./interfaces/ISyncRootReceiver.sol";
import {IMessageReceiver} from "./interfaces/IMessageReceiver.sol";
import {IGigaBridge} from "../gigabridge/interfaces/IGigaBridge.sol";

/**
 * @title AdapterCoreL2
 * @notice the L2 half of the adapter of one L2, see AdapterCoreL1 for the other half. It is the `gigaAdapter` of the
 * Warptoad on that L2, and of any other contract there that has a leaf in the giga tree:
 *   - `updateLeaf` sends a giga leaf to the L1 half
 *   - the roots that arrive from the L1 half are kept here in `rootHistory`, `pushGigaRoot` and `pushSyncRoot`
 *     hand them out
 *   - every root that arrives brings a history root along. Only the newest one is kept, in `historyRoot`, and both
 *     push functions hand it out too
 *   - a message someone sent on L1 is handed to its target, see `_receiveMessage`
 * It knows nothing about the contracts that use it, ex it has never heard of Warptoad.
 * Everything is in here except how the rollup passes messages, since that is different per rollup.
 * A rollup adapter inherits this and:
 *   - implements `_sendGigaLeafToL1`
 *   - calls `_receiveRoot` or `_receiveMessage` when a message from L1 arrives, after it checked that `l1Adapter`
 *     sent it
 */
abstract contract AdapterCoreL2 is IGigaAdapter {
    /// @notice the only address that can call `initialize`
    address public immutable initializer;
    /// @notice the other half on L1, the only sender a message is accepted from. Zero until `initialize`
    address public l1Adapter;
    /// @notice every root that arrived from L1, with its type, the amount of leaves the tree had at that root, and the
    /// historyTreeSize it was made at. Same as `GigaBridge.rootHistory`, but only the roots that were sent here.
    /// NOT_A_ROOT = never arrived
    mapping(uint256 root => IGigaBridge.RootData) public override rootHistory;
    /// @notice the newest history root that arrived from L1, `GigaBridge.historyRoot` can be newer. 0 = none arrived yet
    uint256 public override historyRoot;
    /// @notice amount of leaves the history tree had at `historyRoot`
    uint256 public override historyTreeSize;

    /// @notice a root arrived from L1 and went in `rootHistory`: from now on `pushGigaRoot` or `pushSyncRoot` can hand
    /// it out. Not emitted when the message says nothing new about the root, see `_receiveRoot`.
    /// Same fields as `GigaBridge.RootAddedToHistory`
    event RootReceived(
        uint256 indexed root,
        IGigaBridge.RootType indexed rootType,
        uint256 treeSize,
        uint256 indexed historyTreeSize
    );
    /// @notice a history root arrived from L1 that is newer than the one that was here
    event HistoryRootReceived(uint256 indexed historyRoot, uint256 indexed historyTreeSize);

    error OnlyInitializer(address inCorrectCaller);
    error AlreadyInitialized();
    error NotInitialized();

    /// @param _initializer: the only address that can call `initialize`, ex the deployer
    constructor(address _initializer) {
        initializer = _initializer;
    }

    /// @notice sets `l1Adapter`, only once. Not in the constructor because the L1 half needs the address of this
    /// contract too, so one of the 2 has to be told later
    function initialize(address _l1Adapter) external {
        if (msg.sender != initializer) revert OnlyInitializer(msg.sender);
        if (l1Adapter != address(0)) revert AlreadyInitialized();
        l1Adapter = _l1Adapter;
    }

    /**
     * @notice sends `_gigaLeaf` to the L1 half, which puts it in the giga tree at `_gigaIndex` if `msg.sender` is the
     * updater of that leaf. Anyone gets through here: this half does not know who the updaters are, only L1 does.
     * So a call from the wrong address does not revert, its message is thrown away on L1.
     * TODO the L1 half should message this half who the updater of a leaf is, so the wrong ones revert here already.
     * That is only dev ex, the check on L1 is what keeps the leaf safe.
     * The block number of this L2 goes along in the message, see `_blockNumber`
     * @dev payable because some rollups want a fee for the message, the rollup adapter takes it from msg.value
     */
    function updateLeaf(
        uint256 _gigaLeaf,
        uint256 _gigaIndex,
        uint256 _leafFreshness
    ) external payable {
        if (l1Adapter == address(0)) revert NotInitialized();
        _sendGigaLeafToL1(
            _gigaLeaf,
            _gigaIndex,
            _leafFreshness,
            _blockNumber(),
            msg.sender
        );
    }

    /// @notice gives a giga root that arrived here to `_receiver`, with its size and historyTreeSize, and the newest
    /// history root that arrived here. Anyone can call this, for any receiver. Nobody gets a root by itself when it
    /// arrives, this half does not know who wants them
    function pushGigaRoot(address _receiver, uint256 _gigaRoot) external {
        IGigaBridge.RootData memory _rootData = rootHistory[_gigaRoot];
        if (_rootData.rootType != IGigaBridge.RootType.GIGA_ROOT)
            revert UnknownGigaRoot(_gigaRoot);
        IGigaRootReceiver(_receiver).receiveGigaRoot(
            _gigaRoot,
            _rootData.treeSize,
            _rootData.historyTreeSize,
            historyRoot,
            historyTreeSize
        );
    }

    /// @notice gives a sync root that arrived here to `_receiver`, with its size and historyTreeSize, and the newest
    /// history root that arrived here. Anyone can call this, for any receiver
    function pushSyncRoot(address _receiver, uint256 _syncRoot) external {
        IGigaBridge.RootData memory _rootData = rootHistory[_syncRoot];
        if (_rootData.rootType != IGigaBridge.RootType.SYNC_ROOT)
            revert UnknownSyncRoot(_syncRoot);
        ISyncRootReceiver(_receiver).receiveSyncRoot(
            _syncRoot,
            _rootData.treeSize,
            _rootData.historyTreeSize,
            historyRoot,
            historyTreeSize
        );
    }

    /**
     * @dev stores a root from L1, and the history root that came with it. The rollup adapter calls this when that
     * message from L1 arrives, and it has to check first that `l1Adapter` sent it.
     * The rollup can deliver messages in another order than they were sent in, so a message that says less than what
     * is known here already changes nothing:
     *   - a giga root stays a giga root, same as in GigaBridge. ex: a root is sent as a sync root, becomes a giga root
     *     on L1 and is sent again. If the second message arrives first, the first one changes nothing
     *   - the historyTreeSize of a root never goes down. ex: the giga tree had a root at size 5 and again at size 9,
     *     both were sent. If the one with 9 arrives first, the one with 5 changes nothing
     *   - `historyRoot` is only replaced by a newer one. This is checked apart from `_root`, so a message with an old
     *     root can still bring a newer history root, and the other way around
     * @param _root: a root from `GigaBridge.rootHistory`
     * @param _rootType: GIGA_ROOT or SYNC_ROOT
     * @param _treeSize: amount of leaves the tree had when `_root` was its root
     * @param _historyTreeSize: the size of the history tree right after `_root` went in, see `GigaBridge.rootHistory`
     * @param _messageHistoryRoot: the history root GigaBridge had when this message was sent
     * @param _messageHistoryTreeSize: the size of the history tree when this message was sent
     */
    function _receiveRoot(
        uint256 _root,
        IGigaBridge.RootType _rootType,
        uint256 _treeSize,
        uint256 _historyTreeSize,
        uint256 _messageHistoryRoot,
        uint256 _messageHistoryTreeSize
    ) internal {
        if (l1Adapter == address(0)) revert NotInitialized();

        // the history tree is insert only: higher size = newer, same size = same root
        if (_messageHistoryTreeSize > historyTreeSize) {
            historyRoot = _messageHistoryRoot;
            historyTreeSize = _messageHistoryTreeSize;
            emit HistoryRootReceived(_messageHistoryRoot, _messageHistoryTreeSize);
        }

        IGigaBridge.RootData memory _histRoot = rootHistory[_root];
        // no _histRoot? mapping default everything to 0, so `_newer` also mean first time seen
        bool _newer = _historyTreeSize > _histRoot.historyTreeSize;
        // roots in history needs to most up to date _historyTreeSize
        // the same root can get created twice so with _newer we consistently set the newest _historyTreeSize
        if (_newer) {
            // put in gigaRoot? Yes alway put it in, even if it mean overwritting
            // Or write if root in history is not GIGA_ROOT. So if it is not there or if it is a syncRoot
            if (_rootType == IGigaBridge.RootType.GIGA_ROOT || _histRoot.rootType != IGigaBridge.RootType.GIGA_ROOT) {
                rootHistory[_root] = IGigaBridge.RootData({
                    rootType: _rootType,
                    treeSize: uint104(_treeSize),
                    historyTreeSize: uint104(_historyTreeSize)
                });
                emit RootReceived(_root, _rootType, _treeSize, _historyTreeSize);
            }
        }
    }

    /**
     * @dev hands a message from L1 to its target. The rollup adapter calls this when that message from L1 arrives,
     * and it has to check first that `l1Adapter` sent it.
     * It always calls `receiveMessage`, never calldata the sender picked. Otherwise a message could call
     * `receiveGigaRoot` on a contract that trusts this adapter, with a made up giga root.
     * Reverts when `_target` is not deployed yet, the rollup has to deliver the message again later
     * @param _l1Sender: who called `sendMessage` on the L1 half
     */
    function _receiveMessage(
        address _l1Sender,
        address _target,
        bytes memory _data
    ) internal {
        if (l1Adapter == address(0)) revert NotInitialized();
        IMessageReceiver(_target).receiveMessage(_l1Sender, _data);
    }

    /**
     * @dev the block number of this L2, it goes along with every giga leaf. The L1 half only emits it, as a hint for
     * an sdk: which block of this L2 to look in for what made that giga leaf. So it has to be the number the rpc of
     * this L2 calls the block. On most rollups that is block.number, a rollup adapter overrides this where it is not.
     * ex: on Arbitrum block.number is about the block number of L1, the real one is
     * `ArbSys(address(100)).arbBlockNumber()`
     */
    function _blockNumber() internal view virtual returns (uint256) {
        return block.number;
    }

    /// @dev sends these 5 values to `l1Adapter`, so its `_receiveGigaLeaf` gets called with them
    function _sendGigaLeafToL1(
        uint256 _gigaLeaf,
        uint256 _gigaIndex,
        uint256 _leafFreshness,
        uint256 _l2BlockNumber,
        address _l2Sender
    ) internal virtual;
}
