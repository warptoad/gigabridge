// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AdapterLeaves} from "./AdapterLeaves.sol";

/**
 * @title AdapterCoreL1
 * @notice the L1 half of the adapter of one L2, see AdapterCoreL2 for the other half. Together they are a way to talk
 * to GigaBridge from that L2:
 *   - leaves for contracts on the L2 are registered here, see AdapterLeaves
 *   - a giga leaf that arrives from the L2 half goes into the giga tree, if the updater of that leaf sent it
 *   - giga roots are sent to the L2 half
 *   - anyone can send a message to a contract on the L2, see `sendMessage`
 * It knows nothing about the contracts that use it, ex it has never heard of Warptoad.
 * Everything is in here except how the rollup passes messages, since that is different per rollup.
 * A rollup adapter inherits this and:
 *   - implements `_sendGigaRootToL2` and `_sendMessageToL2`
 *   - calls `_receiveGigaLeaf` when a message from the L2 arrives, after it checked that `l2Adapter` sent it
 */
abstract contract AdapterCoreL1 is AdapterLeaves {
    /// @notice the only address that can call `initialize`
    address public immutable initializer;
    /// @notice the other half on the L2, the only sender a message is accepted from. Zero until `initialize`
    address public l2Adapter;

    error OnlyInitializer(address inCorrectCaller);
    error AlreadyInitialized();
    error NotInitialized();

    /**
     * @param _gigaBridge: GigaBridge on this chain
     * @param _initializer: the only address that can call `initialize`, ex the deployer
     */
    constructor(address _gigaBridge, address _initializer) AdapterLeaves(_gigaBridge) {
        initializer = _initializer;
    }

    /// @notice sets `l2Adapter`, only once. Not in the constructor because the L2 half is deployed after this contract
    function initialize(address _l2Adapter) external {
        if (msg.sender != initializer) revert OnlyInitializer(msg.sender);
        if (l2Adapter != address(0)) revert AlreadyInitialized();
        l2Adapter = _l2Adapter;
    }

    /**
     * @notice sends the root the giga tree has right now to the L2 half, with its size. Anyone can call this.
     * payable because most rollups want a fee for an L1 -> L2 message, the rollup adapter takes it from msg.value
     * TODO also send sync roots, once the sync tree in GigaBridge puts every leaf at its own index
     * TODO (jimjim) should later be able to send any old gigaRoot or syncRoot (warptoad is cool with either syncRoot or gigaRoot, but other contracts might not want that so make sendSyncRoot)
     */
    function sendGigaRoot() external payable {
        if (l2Adapter == address(0)) revert NotInitialized();
        uint256 _gigaRoot = gigaBridge.gigaRoot();
        (, uint256 _treeSize, ) = gigaBridge.rootHistory(_gigaRoot);
        _sendGigaRootToL2(_gigaRoot, _treeSize);
    }

    /// @notice the L2 half calls `IMessageReceiver(_target).receiveMessage(msg.sender, _data)` on the L2.
    /// Anyone can call this, the receiver decides which senders it listens to
    function sendMessage(address _target, bytes calldata _data) external payable {
        if (l2Adapter == address(0)) revert NotInitialized();
        _sendMessageToL2(msg.sender, _target, _data);
    }

    /**
     * @dev puts a giga leaf from the L2 into the giga tree. The rollup adapter calls this when a message from the L2
     * arrives, and it has to check first that `l2Adapter` sent that message
     * @param _gigaLeaf: the new value of the leaf
     * @param _gigaIndex: the leaf to change
     * @param _leafTimeStamp: the stamp `_l2Sender` gave its giga leaf. Messages can arrive in another order than they
     * were sent in. GigaBridge finds an old one by this stamp: it does not stay in the giga tree, but a sync tree
     * can use it
     * @param _l2Sender: who called `updateLeaf` on the L2 half. The L2 half lets anyone through, the check is here
     */
    function _receiveGigaLeaf(
        uint256 _gigaLeaf,
        uint256 _gigaIndex,
        uint256 _leafTimeStamp,
        address _l2Sender
    ) internal {
        if (l2Adapter == address(0)) revert NotInitialized();
        // reverts when `_l2Sender` is not the updater of `_gigaIndex`
        _updateLeaf(_gigaLeaf, _gigaIndex, _leafTimeStamp, _l2Sender);
    }

    /// @dev sends these 2 values to `l2Adapter`, so its `_receiveGigaRoot` gets called with them
    function _sendGigaRootToL2(uint256 _gigaRoot, uint256 _treeSize) internal virtual;

    /// @dev sends these 3 values to `l2Adapter`, so its `_receiveMessage` gets called with them
    function _sendMessageToL2(address _l1Sender, address _target, bytes calldata _data) internal virtual;
}
