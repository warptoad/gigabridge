// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaBridge} from "../gigabridge/interfaces/IGigaBridge.sol";
import {IGigaAdapterL1} from "./interfaces/IGigaAdapterL1.sol";
import {IGigaBlocker} from "./interfaces/IGigaBlocker.sol";

/**
 * @title AdapterLeaves
 * @notice the leaves an adapter has in the giga tree, and who they belong to. Every adapter has this on L1:
 * L1Adapter and AdapterCoreL1 inherit it.
 * At GigaBridge the adapter itself is owner and updater of every leaf it registered. In here it keeps the real owner,
 * updater and blocker of each leaf:
 *   - owner: an address on L1. It can set another updater or blocker, and hand the leaf to another owner
 *   - updater: an address on the chain of this adapter. Only its giga leaves go in the giga tree
 *   - blocker: a contract on L1 that can stop those giga leaves, see IGigaBlocker. Can be nobody
 * ex: `register(deployer, warptoadOnBase, address(0))` on the L1 half of Base's adapter gives giga index 7. Now only
 * warptoadOnBase can change leaf 7, nothing can block it, and only deployer can change either of those.
 */
abstract contract AdapterLeaves is IGigaAdapterL1 {
    IGigaBridge public immutable gigaBridge;
    /// @notice address(0) = this adapter did not register that leaf, or its owner gave it to nobody
    mapping(uint256 gigaIndex => address owner) public owners;
    mapping(uint256 gigaIndex => address updater) public updaters;
    /// @notice address(0) = no blocker
    mapping(uint256 gigaIndex => address blocker) public blockers;

    /// @param _gigaBridge: GigaBridge on this chain
    constructor(address _gigaBridge) {
        gigaBridge = IGigaBridge(_gigaBridge);
    }

    function register(address _owner, address _updater, address _blocker) external returns (uint256 _gigaIndex) {
        // always 0, so a leaf never has a value that did not come from its updater.
        // Owner and updater at GigaBridge are this contract. Nothing in here calls `transferOwnerOfLeafIndex`, and
        // `setUpdater` only calls `setUpdaterOfLeafIndex` with this contract as updater again.
        // So this leaf can only ever change through `_updateLeaf`
        (, _gigaIndex) = gigaBridge.registerNewLeaf(0, address(this), address(this));
        owners[_gigaIndex] = _owner;
        updaters[_gigaIndex] = _updater;
        blockers[_gigaIndex] = _blocker;
        emit LeafRegistered(_owner, _updater, _gigaIndex, _blocker);
    }

    function setUpdater(uint256 _gigaIndex, address _newUpdater, uint256 _leafFreshness) external {
        if (msg.sender != owners[_gigaIndex]) revert OnlyOwner(_gigaIndex, msg.sender);
        updaters[_gigaIndex] = _newUpdater;
        // this contract stays the updater at GigaBridge, the call is only here to set the leafFreshness
        gigaBridge.setUpdaterOfLeafIndex(_gigaIndex, address(this), _leafFreshness);
        emit UpdaterSet(_gigaIndex, _newUpdater, _leafFreshness);
    }

    function setBlocker(uint256 _gigaIndex, address _newBlocker) external {
        if (msg.sender != owners[_gigaIndex]) revert OnlyOwner(_gigaIndex, msg.sender);
        blockers[_gigaIndex] = _newBlocker;
        emit BlockerSet(_gigaIndex, _newBlocker);
    }

    function transferOwner(uint256 _gigaIndex, address _newOwner) external {
        if (msg.sender != owners[_gigaIndex]) revert OnlyOwner(_gigaIndex, msg.sender);
        owners[_gigaIndex] = _newOwner;
        emit OwnerTransferred(_gigaIndex, _newOwner);
    }

    /// @dev the only way a leaf of this adapter changes. Reverts when `_sender` is not the updater of the leaf, or
    /// the blocker of the leaf says no
    /// @param _leafFreshness: how recent `_gigaLeaf` is, see `GigaBridge.updateLeaf`. A giga leaf with a lower one
    /// than the leaf has now is stale: it does not stay in the giga tree
    /// @param _l2BlockNumber: the block `_sender` asked for it in, on the chain of this adapter. Only emitted, see
    /// `NewGigaLeaf`
    /// @param _sender: who asked for it on the chain of this adapter, has to be the updater of `_gigaIndex`
    function _updateLeaf(
        uint256 _gigaLeaf,
        uint256 _gigaIndex,
        uint256 _leafFreshness,
        uint256 _l2BlockNumber,
        address _sender
    ) internal {
        if (_sender != updaters[_gigaIndex]) revert OnlyUpdater(_gigaIndex, _sender);
        // no blocker = no call. With one: true reverts, and so does a call that fails, ex the blocker has no code.
        // The blocker runs before anything changed in here or at GigaBridge
        address _blocker = blockers[_gigaIndex];
        if (
            _blocker != address(0) &&
            IGigaBlocker(_blocker).isBlocked(_gigaIndex, _gigaLeaf, _leafFreshness, _l2BlockNumber)
        ) revert Blocked(_gigaIndex, _blocker);
        emit NewGigaLeaf(_gigaIndex, _gigaLeaf, _leafFreshness, _l2BlockNumber);
        gigaBridge.updateLeaf(_gigaLeaf, _gigaIndex, _leafFreshness);
    }
}
