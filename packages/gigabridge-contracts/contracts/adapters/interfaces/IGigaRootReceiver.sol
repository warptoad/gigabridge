// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev a contract that gets giga roots from an adapter, ex Warptoad.
/// A contract that also wants sync roots implements ISyncRootReceiver too
interface IGigaRootReceiver {
    /// @param _gigaRoot: a root the giga tree in GigaBridge on L1 has or had
    /// @param _treeSize: amount of leaves the giga tree had when `_gigaRoot` was its root
    /// @param _historyTreeSize: amount of leaves the history tree had right after `_gigaRoot` went in, see
    /// `GigaBridge.rootHistory`. Of 2 giga roots the one with the higher number is more recent. Roots can be handed over
    /// in any order, so a receiver that wants the most recent one keeps the one with the highest number
    /// @param _latestHistoryRoot: the newest history root the adapter knows, not the one of when `_gigaRoot` was made.
    /// Every giga root and sync root up to then is a leaf in there, see `GigaBridge.historyRoot`
    /// @param _latestHistoryTreeSize: amount of leaves the history tree had at `_latestHistoryRoot`. Higher = newer
    function receiveGigaRoot(
        uint256 _gigaRoot,
        uint256 _treeSize,
        uint256 _historyTreeSize,
        uint256 _latestHistoryRoot,
        uint256 _latestHistoryTreeSize
    ) external;
}
