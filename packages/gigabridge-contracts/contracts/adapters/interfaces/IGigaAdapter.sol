// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaBridge} from "../../gigabridge/interfaces/IGigaBridge.sol";

/// @dev the adapter on the same chain as a contract that has a leaf in the giga tree, ex the `gigaAdapter` of Warptoad.
/// It is how that contract talks to GigaBridge on L1: its giga leaf goes up, roots come down.
/// `updateLeaf`, `rootHistory`, `historyRoot` and `historyTreeSize` have the same names and args as on GigaBridge.
/// On an L2 this is the L2 half of the adapter (AdapterCoreL2), on L1 it is L1Adapter
interface IGigaAdapter {
    error UnknownGigaRoot(uint256 gigaRoot);
    error UnknownSyncRoot(uint256 syncRoot);

    /**
     * @notice puts `_gigaLeaf` in the giga tree at `_gigaIndex`. Only gets there when `msg.sender` is the updater of
     * that leaf, see `IGigaAdapterL1.register`. Same args as `GigaBridge.updateLeaf`
     * @param _leafFreshness: how recent `_gigaLeaf` is, the caller picks it. It can be any number that never goes
     * down: a counter, a block number, etc. ex: Warptoad passes the size of its tree, that only grows.
     * A giga leaf with a lower one than the leaf has now is stale: it does not stay in the giga tree, but a sync
     * tree can use it. That is how a message that arrives on L1 after a newer one is found.
     * The adapter adds the block number of its own chain to the message by itself, see `IGigaAdapterL1.NewGigaLeaf`
     * @dev payable because some rollups want a fee for a message to L1
     */
    function updateLeaf(uint256 _gigaLeaf, uint256 _gigaIndex, uint256 _leafFreshness) external payable;

    /**
     * @notice the roots this adapter knows, same as `GigaBridge.rootHistory`. On an L2 that is only the roots that
     * were sent there, on L1 it is every root GigaBridge has
     * @return rootType GIGA_ROOT or SYNC_ROOT. NOT_A_ROOT = this adapter does not know `_root`
     * @return treeSize amount of leaves the tree had at `_root`
     * @return historyTreeSize amount of leaves the history tree had right after `_root` went in. Every giga root and
     * sync root adds one, so of 2 roots the one with the higher number was made later
     */
    function rootHistory(uint256 _root)
        external
        view
        returns (IGigaBridge.RootType rootType, uint104 treeSize, uint104 historyTreeSize);

    /// @notice the newest history root this adapter knows, both push functions hand it out. Every root in
    /// `GigaBridge.rootHistory` up to then is a leaf in there. On L1 it is always the one of right now
    function historyRoot() external view returns (uint256);

    /// @notice amount of leaves the history tree had at `historyRoot`. Higher = newer
    function historyTreeSize() external view returns (uint256);

    /// @notice gives a giga root this adapter knows to `_receiver`, see IGigaRootReceiver.
    /// Only a GIGA_ROOT in `rootHistory` gets through. Anyone can call this, for any receiver
    function pushGigaRoot(address _receiver, uint256 _gigaRoot) external;

    /// @notice gives a sync root this adapter knows to `_receiver`, see ISyncRootReceiver.
    /// Only a SYNC_ROOT in `rootHistory` gets through, a giga root goes through `pushGigaRoot`.
    /// Anyone can call this, for any receiver
    function pushSyncRoot(address _receiver, uint256 _syncRoot) external;
}
