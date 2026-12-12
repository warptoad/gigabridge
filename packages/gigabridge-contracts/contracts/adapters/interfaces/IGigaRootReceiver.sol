// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev a contract that gets giga roots from an adapter, ex Warptoad
interface IGigaRootReceiver {
    /// @param _gigaRoot: a root of the giga tree on L1
    /// @param _treeSize: amount of leaves the giga tree had when `_gigaRoot` was its root
    function receiveGigaRoot(uint256 _gigaRoot, uint256 _treeSize) external;
}
