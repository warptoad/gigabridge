// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev a contract that gets sync roots from an adapter, ex Warptoad.
/// Separate from IGigaRootReceiver, so a contract that only trusts giga roots does not have this function at all
interface ISyncRootReceiver {
    /// @param _syncRoot: a root of a sync tree made in GigaBridge on L1, see `GigaBridge.createNewSyncTree`
    /// @param _treeSize: amount of leaves the sync tree had
    /// @param _historyTreeSize: amount of leaves the history tree had right after `_syncRoot` went in, see
    /// `GigaBridge.rootHistory`. It says when the sync tree was made, nothing about how recent the leaves in it are
    /// @param _latestHistoryRoot: the newest history root the adapter knows, not the one of when `_syncRoot` was made.
    /// Every giga root and sync root up to then is a leaf in there, see `GigaBridge.historyRoot`
    /// @param _latestHistoryTreeSize: amount of leaves the history tree had at `_latestHistoryRoot`. Higher = newer
    function receiveSyncRoot(
        uint256 _syncRoot,
        uint256 _treeSize,
        uint256 _historyTreeSize,
        uint256 _latestHistoryRoot,
        uint256 _latestHistoryTreeSize
    ) external;
}
