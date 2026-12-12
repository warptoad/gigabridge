// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev a contract that gets sync roots from an adapter, ex Warptoad.
/// Separate from IGigaRootReceiver, so a contract that only trusts giga roots does not have this function at all
interface ISyncRootReceiver {
    /// @param _syncRoot: a root of a sync tree made in GigaBridge on L1, see `GigaBridge.createNewSyncTree`
    /// @param _treeSize: amount of leaves the sync tree had
    function receiveSyncRoot(uint256 _syncRoot, uint256 _treeSize) external;
}
