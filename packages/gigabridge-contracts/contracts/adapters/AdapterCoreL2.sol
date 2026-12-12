// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaAdapter} from "./interfaces/IGigaAdapter.sol";
import {IGigaRootReceiver} from "./interfaces/IGigaRootReceiver.sol";
import {IMessageReceiver} from "./interfaces/IMessageReceiver.sol";

/**
 * @title AdapterCoreL2
 * @notice the L2 half of the adapter of one L2, see AdapterCoreL1 for the other half. It is the `gigaAdapter` of the
 * Warptoad on that L2, and of any other contract there that has a leaf in the giga tree:
 *   - `updateLeaf` sends a giga leaf to the L1 half
 *   - the giga roots that arrive from the L1 half are kept here, `pushGigaRoot` hands them out
 *   - a message someone sent on L1 is handed to its target, see `_receiveMessage`
 * It knows nothing about the contracts that use it, ex it has never heard of Warptoad.
 * Everything is in here except how the rollup passes messages, since that is different per rollup.
 * A rollup adapter inherits this and:
 *   - implements `_sendGigaLeafToL1`
 *   - calls `_receiveGigaRoot` or `_receiveMessage` when a message from L1 arrives, after it checked that `l1Adapter`
 *     sent it
 */
abstract contract AdapterCoreL2 is IGigaAdapter {
    /// @notice the only address that can call `initialize`
    address public immutable initializer;
    /// @notice the other half on L1, the only sender a message is accepted from. Zero until `initialize`
    address public l1Adapter;
    /// @notice every giga root that arrived from L1, with the amount of leaves the giga tree had at that root.
    /// 0 = never arrived
    mapping(uint256 gigaRoot => uint256 treeSize) public gigaRoots;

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
     * That is only dev ex, the check on L1 is what keeps the leaf safe
     * @dev payable because some rollups want a fee for the message, the rollup adapter takes it from msg.value
     */
    function updateLeaf(uint256 _gigaLeaf, uint256 _gigaIndex, uint256 _leafTimeStamp) external payable {
        if (l1Adapter == address(0)) revert NotInitialized();
        _sendGigaLeafToL1(_gigaLeaf, _gigaIndex, _leafTimeStamp, msg.sender);
    }

    /// @notice gives a giga root that arrived here to `_receiver`. Anyone can call this, for any receiver.
    /// Nobody gets a giga root by itself when it arrives, this half does not know who wants them
    function pushGigaRoot(address _receiver, uint256 _gigaRoot) external {
        uint256 _treeSize = gigaRoots[_gigaRoot];
        if (_treeSize == 0) revert UnknownGigaRoot(_gigaRoot);
        IGigaRootReceiver(_receiver).receiveGigaRoot(_gigaRoot, _treeSize);
    }

    /**
     * @dev stores a giga root from L1. The rollup adapter calls this when that message from L1 arrives, and it has to
     * check first that `l1Adapter` sent it
     * @param _gigaRoot: a root of the giga tree
     * @param _treeSize: amount of leaves the giga tree had when `_gigaRoot` was its root
     */
    function _receiveGigaRoot(uint256 _gigaRoot, uint256 _treeSize) internal {
        if (l1Adapter == address(0)) revert NotInitialized();
        gigaRoots[_gigaRoot] = _treeSize;
    }

    /**
     * @dev hands a message from L1 to its target. The rollup adapter calls this when that message from L1 arrives,
     * and it has to check first that `l1Adapter` sent it.
     * It always calls `receiveMessage`, never calldata the sender picked. Otherwise a message could call
     * `receiveGigaRoot` on a contract that trusts this adapter, with a made up giga root.
     * Reverts when `_target` is not deployed yet, the rollup has to deliver the message again later
     * @param _l1Sender: who called `sendMessage` on the L1 half
     */
    function _receiveMessage(address _l1Sender, address _target, bytes memory _data) internal {
        if (l1Adapter == address(0)) revert NotInitialized();
        IMessageReceiver(_target).receiveMessage(_l1Sender, _data);
    }

    /// @dev sends these 4 values to `l1Adapter`, so its `_receiveGigaLeaf` gets called with them
    function _sendGigaLeafToL1(
        uint256 _gigaLeaf,
        uint256 _gigaIndex,
        uint256 _leafTimeStamp,
        address _l2Sender
    ) internal virtual;
}
