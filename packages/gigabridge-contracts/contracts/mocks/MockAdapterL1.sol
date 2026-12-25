// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AdapterCoreL1} from "../adapters/AdapterCoreL1.sol";
import {IGigaBridge} from "../gigabridge/interfaces/IGigaBridge.sol";

/// @dev Test-only L1 half of an adapter, see MockAdapterL2 for the other half. There is no rollup here: a message to
/// the L2 is only an event, and a message from the L2 is handed in by `relayer`, a test account that plays the rollup.
/// ex: MockAdapterL2 on the L2 emits `GigaLeafToL1` -> relayer calls `mockGigaLeafFromL2` here with those 5 values
contract MockAdapterL1 is AdapterCoreL1 {
    /// @notice the only address that can hand in a message. A real rollup adapter checks that `l2Adapter` sent it
    address public immutable relayer;

    /// @notice a message to the L2 half, the relayer hands these 6 values to `MockAdapterL2.mockRootFromL1`
    event RootToL2(
        uint256 root,
        IGigaBridge.RootType rootType,
        uint256 treeSize,
        uint256 historyTreeSize,
        uint256 messageHistoryRoot,
        uint256 messageHistoryTreeSize
    );
    /// @notice a message to the L2 half, the relayer hands these 3 values to `MockAdapterL2.mockMessageFromL1`
    event MessageToL2(address l1Sender, address target, bytes data);

    error OnlyRelayer(address inCorrectCaller);

    constructor(address _gigaBridge, address _initializer, address _relayer) AdapterCoreL1(_gigaBridge, _initializer) {
        relayer = _relayer;
    }

    function _sendRootToL2(
        uint256 _root,
        IGigaBridge.RootType _rootType,
        uint256 _treeSize,
        uint256 _historyTreeSize,
        uint256 _messageHistoryRoot,
        uint256 _messageHistoryTreeSize
    ) internal override {
        emit RootToL2(_root, _rootType, _treeSize, _historyTreeSize, _messageHistoryRoot, _messageHistoryTreeSize);
    }

    function _sendMessageToL2(address _l1Sender, address _target, bytes calldata _data) internal override {
        emit MessageToL2(_l1Sender, _target, _data);
    }

    function mockGigaLeafFromL2(
        uint256 _gigaLeaf,
        uint256 _gigaIndex,
        uint256 _leafFreshness,
        uint256 _l2BlockNumber,
        address _l2Sender
    ) external {
        if (msg.sender != relayer) revert OnlyRelayer(msg.sender);
        _receiveGigaLeaf(_gigaLeaf, _gigaIndex, _leafFreshness, _l2BlockNumber, _l2Sender);
    }
}
