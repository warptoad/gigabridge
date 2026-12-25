// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaBridge} from "../gigabridge/interfaces/IGigaBridge.sol";
import {AdapterLeaves} from "./AdapterLeaves.sol";

// TODO warptoad needs to block messages from reaching gigaBridge if it detected a rollup upgraded their state transition function
// We need to check history of upgrades NOT just version numbers or bytecode. Arbitrum security councel showed us that 
// they can just upgrade to a backdoored state transition functions, do invalid state transition and then revert back to a old rollup version/bytecode
// So L1 adapters should also allow a blocker to be set per gigaIndex. 
// So warptoad can set an immutable contract that check "any upgrades to this rollup since i got deployed?"
// If so i block it. 
// (AFAIK this is really stupidly hard to detect with bassically all rollups, 
// all i need i a fucking counter somewhere that ++ if shit changes.
// But only anwser i get so far is "look at events", 
// yeah bro let my immutable contract proof a whole damn chain of blockheaders up untill that dam message was passed, then do exclusion proof on EVERY FUCKING receiptsRoot in those blocks)


/**
 * @title AdapterCoreL1
 * @notice the L1 half of the adapter of one L2, see AdapterCoreL2 for the other half. Together they are a way to talk
 * to GigaBridge from that L2:
 *   - leaves for contracts on the L2 are registered here, see AdapterLeaves
 *   - a giga leaf that arrives from the L2 half goes into the giga tree, if the updater of that leaf sent it
 *   - roots from `GigaBridge.rootHistory` are sent to the L2 half, giga roots and sync roots
 *   - anyone can send a message to a contract on the L2, see `sendMessage`
 * It knows nothing about the contracts that use it, ex it has never heard of Warptoad.
 * Everything is in here except how the rollup passes messages, since that is different per rollup.
 * A rollup adapter inherits this and:
 *   - implements `_sendRootToL2` and `_sendMessageToL2`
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
    error UnknownRoot(uint256 root);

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
     * @notice sends the root the giga tree has right now to the L2 half, see `sendRoot`. Anyone can call this.
     * payable because most rollups want a fee for an L1 -> L2 message, the rollup adapter takes it from msg.value
     */
    function sendGigaRoot() external payable {
        sendRoot(gigaBridge.gigaRoot());
    }

    /**
     * @notice sends any root from `GigaBridge.rootHistory` to the L2 half, with its type, size and historyTreeSize: an
     * old giga root, or a sync root. Anyone can call this.
     * The type goes along, so the L2 half knows if `pushGigaRoot` or `pushSyncRoot` hands it out.
     * The historyTreeSize goes along, so a contract on the L2 can tell which giga root is the most recent one.
     * The history root GigaBridge has right now always goes along too, with its own size. Also when `_root` is an old
     * one. ex: `_root` went in the history tree at size 5, the history root that goes along has size 12
     */
    function sendRoot(uint256 _root) public payable {
        if (l2Adapter == address(0)) revert NotInitialized();
        (IGigaBridge.RootType _rootType, uint256 _treeSize, uint256 _historyTreeSize) = gigaBridge.rootHistory(_root);
        if (_rootType == IGigaBridge.RootType.NOT_A_ROOT) revert UnknownRoot(_root);
        _sendRootToL2(
            _root,
            _rootType,
            _treeSize,
            _historyTreeSize,
            gigaBridge.historyRoot(),
            gigaBridge.historyTreeSize()
        );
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
     * @param _leafFreshness: the leafFreshness `_l2Sender` gave its giga leaf. Messages can arrive in another order
     * than they were sent in. GigaBridge finds an old one by this number: it does not stay in the giga tree, but a
     * sync tree can use it
     * @param _l2BlockNumber: the block of the L2 `_l2Sender` called in, the L2 half added it. Only emitted, see
     * `NewGigaLeaf`
     * @param _l2Sender: who called `updateLeaf` on the L2 half. The L2 half lets anyone through, the check is here
     */
    function _receiveGigaLeaf(
        uint256 _gigaLeaf,
        uint256 _gigaIndex,
        uint256 _leafFreshness,
        uint256 _l2BlockNumber,
        address _l2Sender
    ) internal {
        if (l2Adapter == address(0)) revert NotInitialized();
        // reverts when `_l2Sender` is not the updater of `_gigaIndex`
        _updateLeaf(_gigaLeaf, _gigaIndex, _leafFreshness, _l2BlockNumber, _l2Sender);
    }

    /// @dev sends these 6 values to `l2Adapter`, so its `_receiveRoot` gets called with them.
    /// The first 4 are about `_root`, the last 2 are the history root of right now and its size
    function _sendRootToL2(
        uint256 _root,
        IGigaBridge.RootType _rootType,
        uint256 _treeSize,
        uint256 _historyTreeSize,
        uint256 _messageHistoryRoot,
        uint256 _messageHistoryTreeSize
    ) internal virtual;

    /// @dev sends these 3 values to `l2Adapter`, so its `_receiveMessage` gets called with them
    function _sendMessageToL2(address _l1Sender, address _target, bytes calldata _data) internal virtual;
}
