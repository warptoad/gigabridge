// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaBlocker} from "../adapters/interfaces/IGigaBlocker.sol";

/// @dev Test-only blocker that keeps track of what it saw: a giga index can not get 2 giga leaves with the same
/// l2BlockNumber. ex: 2 updates of one leaf in the same block of the L2, the second one is blocked.
/// It only listens to `adapter`, otherwise anyone could call `isBlocked` and use up a block number
contract MockStatefulBlocker is IGigaBlocker {
    address public immutable adapter;
    mapping(uint256 gigaIndex => mapping(uint256 l2BlockNumber => bool)) public seen;
    /// @notice how often `adapter` asked
    uint256 public calls;

    error OnlyAdapter(address inCorrectCaller);

    constructor(address _adapter) {
        adapter = _adapter;
    }

    function isBlocked(uint256 _gigaIndex, uint256, uint256, uint256 _l2BlockNumber) external returns (bool) {
        if (msg.sender != adapter) revert OnlyAdapter(msg.sender);
        calls++;
        if (seen[_gigaIndex][_l2BlockNumber]) return true;
        seen[_gigaIndex][_l2BlockNumber] = true;
        return false;
    }
}
