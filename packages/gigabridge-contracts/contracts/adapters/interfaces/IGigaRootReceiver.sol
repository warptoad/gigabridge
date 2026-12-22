// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev a contract that gets giga roots from an adapter, ex Warptoad.
/// A contract that also wants sync roots implements ISyncRootReceiver too
interface IGigaRootReceiver {
    /// @param _gigaRoot: a root the giga tree in GigaBridge on L1 has or had
    /// @param _treeSize: amount of leaves the giga tree had when `_gigaRoot` was its root
    /// @param _gigaCounter: the count the giga tree was at when `_gigaRoot` was its root, see `GigaBridge.gigaCounter`.
    /// Of 2 giga roots the one with the higher count is more recent. Roots can be handed over in any order, so a
    /// receiver that wants the most recent one keeps the one with the highest count
    function receiveGigaRoot(uint256 _gigaRoot, uint256 _treeSize, uint256 _gigaCounter) external;
}
