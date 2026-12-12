// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaBridge} from "../../gigabridge/interfaces/IGigaBridge.sol";

/// @dev the adapter on the same chain as a contract that has a leaf in the giga tree, ex the `gigaAdapter` of Warptoad.
/// It is how that contract talks to GigaBridge on L1: its giga leaf goes up, roots come down.
/// `updateLeaf` and `rootHistory` have the same names and args as on GigaBridge.
/// On an L2 this is the L2 half of the adapter (AdapterCoreL2), on L1 it is L1Adapter
interface IGigaAdapter {
    error UnknownGigaRoot(uint256 gigaRoot);
    error UnknownSyncRoot(uint256 syncRoot);

    /**
     * @notice puts `_gigaLeaf` in the giga tree at `_gigaIndex`. Only gets there when `msg.sender` is the updater of
     * that leaf, see `IGigaAdapterL1.register`. Same args as `GigaBridge.updateLeaf`
     * @param _leafTimeStamp: how recent `_gigaLeaf` is, the caller picks it. It can be any kind of stamp: unix time,
     * a block number, a counter, etc. ex: Warptoad passes block.number.
     * A giga leaf with a lower stamp than the leaf has now is stale: it does not stay in the giga tree, but a sync
     * tree can use it. That is how a message that arrives on L1 after a newer one is found
     * @dev payable because some rollups want a fee for a message to L1
     */
    function updateLeaf(uint256 _gigaLeaf, uint256 _gigaIndex, uint256 _leafTimeStamp) external payable;

    /**
     * @notice the roots this adapter knows, same as `GigaBridge.rootHistory`. On an L2 that is only the roots that
     * were sent there, on L1 it is every root GigaBridge has
     * @return rootType GIGA_ROOT or SYNC_ROOT. NOT_A_ROOT = this adapter does not know `_root`
     * @return treeSize amount of leaves the tree had at `_root`
     */
    function rootHistory(uint256 _root) external view returns (IGigaBridge.RootType rootType, uint256 treeSize);

    /// @notice gives a giga root this adapter knows to `_receiver`, see IGigaRootReceiver.
    /// Only a GIGA_ROOT in `rootHistory` gets through. Anyone can call this, for any receiver
    function pushGigaRoot(address _receiver, uint256 _gigaRoot) external;

    /// @notice gives a sync root this adapter knows to `_receiver`, see ISyncRootReceiver.
    /// Only a SYNC_ROOT in `rootHistory` gets through, a giga root goes through `pushGigaRoot`.
    /// Anyone can call this, for any receiver
    function pushSyncRoot(address _receiver, uint256 _syncRoot) external;
}
