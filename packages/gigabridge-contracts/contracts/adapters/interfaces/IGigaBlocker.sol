// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev a contract that can stop giga leaves from reaching GigaBridge. The owner of a leaf picks one when it
/// registers the leaf at an adapter, see `IGigaAdapterL1.register`. One blocker can be used for many leaves, on many
/// adapters.
/// ex: a blocker for Warptoad that says true once the rollup of that adapter changed its state transition function
interface IGigaBlocker {
    /**
     * @notice the adapter on L1 calls this for every giga leaf of a leaf with this blocker, right before the giga
     * leaf goes to GigaBridge. Also for a stale one. `msg.sender` is that adapter.
     * true = blocked: the adapter reverts, nothing changes. The adapter also reverts when this call fails.
     * Not view on purpose, so a blocker can keep track of what it saw. An implementation can still be view.
     * A blocker that keeps track has to check that `msg.sender` is an adapter it knows: anyone can call this
     * @param _gigaIndex: the leaf that is about to change
     * @param _gigaLeaf: the value it is about to get
     * @param _leafFreshness: what the updater gave it, see `IGigaAdapter.updateLeaf`
     * @param _l2BlockNumber: the block the updater called `updateLeaf` in, on its own chain
     */
    function isBlocked(
        uint256 _gigaIndex,
        uint256 _gigaLeaf,
        uint256 _leafFreshness,
        uint256 _l2BlockNumber
    ) external returns (bool);
}
