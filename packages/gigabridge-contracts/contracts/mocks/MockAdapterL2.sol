// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AdapterCoreL2} from "../adapters/AdapterCoreL2.sol";
import {IGigaBridge} from "../gigabridge/interfaces/IGigaBridge.sol";

/// @dev Test-only L2 half of an adapter, see MockAdapterL1 for the other half. There is no rollup here: a message to
/// L1 is only an event, and a message from L1 is handed in by `relayer`, a test account that plays the rollup.
/// ex: MockAdapterL1 on L1 emits `RootToL2` -> relayer calls `mockRootFromL1` here with those 6 values
contract MockAdapterL2 is AdapterCoreL2 {
    /// @notice the only address that can hand in a message. A real rollup adapter checks that `l1Adapter` sent it
    address public immutable relayer;

    /// @notice the message to the L1 half, the relayer hands these 5 values to `MockAdapterL1.mockGigaLeafFromL2`
    event GigaLeafToL1(uint256 gigaLeaf, uint256 gigaIndex, uint256 leafFreshness, uint256 l2BlockNumber, address l2Sender);

    error OnlyRelayer(address inCorrectCaller);

    constructor(address _initializer, address _relayer) AdapterCoreL2(_initializer) {
        relayer = _relayer;
    }

    function _sendGigaLeafToL1(
        uint256 _gigaLeaf,
        uint256 _gigaIndex,
        uint256 _leafFreshness,
        uint256 _l2BlockNumber,
        address _l2Sender
    ) internal override {
        emit GigaLeafToL1(_gigaLeaf, _gigaIndex, _leafFreshness, _l2BlockNumber, _l2Sender);
    }

    function mockRootFromL1(
        uint256 _root,
        IGigaBridge.RootType _rootType,
        uint256 _treeSize,
        uint256 _historyTreeSize,
        uint256 _messageHistoryRoot,
        uint256 _messageHistoryTreeSize
    ) external {
        if (msg.sender != relayer) revert OnlyRelayer(msg.sender);
        _receiveRoot(_root, _rootType, _treeSize, _historyTreeSize, _messageHistoryRoot, _messageHistoryTreeSize);
    }

    function mockMessageFromL1(address _l1Sender, address _target, bytes calldata _data) external {
        if (msg.sender != relayer) revert OnlyRelayer(msg.sender);
        _receiveMessage(_l1Sender, _target, _data);
    }
}
