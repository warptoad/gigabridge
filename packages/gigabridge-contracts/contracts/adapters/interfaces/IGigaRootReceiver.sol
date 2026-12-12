// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev a contract that gets giga roots from an adapter, ex Warptoad.
/// A contract that also wants sync roots implements ISyncRootReceiver too
interface IGigaRootReceiver {
    /// @param _gigaRoot: a root the giga tree in GigaBridge on L1 has or had
    /// @param _treeSize: amount of leaves the giga tree had when `_gigaRoot` was its root
    function receiveGigaRoot(uint256 _gigaRoot, uint256 _treeSize) external;
}
