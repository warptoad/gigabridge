// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaBridge} from "../gigabridge/interfaces/IGigaBridge.sol";
import {IGigaAdapter} from "./interfaces/IGigaAdapter.sol";
import {IGigaRootReceiver} from "./interfaces/IGigaRootReceiver.sol";
import {ISyncRootReceiver} from "./interfaces/ISyncRootReceiver.sol";
import {IMessageReceiver} from "./interfaces/IMessageReceiver.sol";
import {AdapterLeaves} from "./AdapterLeaves.sol";

// @TODO @JIMJIM we should be able to do without this. Later find a way to just use gigaBridge directly

/**
 * @title L1Adapter
 * @notice the adapter for contracts that live on L1, ex Warptoad on L1. GigaBridge is on the same chain, so nothing
 * is sent crosschain here: every function is one call. It is here so a Warptoad on L1 works the same as one on an L2.
 * It is both halves of an adapter in one contract: leaves are registered here (IGigaAdapterL1, see AdapterLeaves),
 * and their updaters use it here too (IGigaAdapter).
 * It knows nothing about the contracts that use it, and has no constructor arg besides GigaBridge.
 */
contract L1Adapter is AdapterLeaves, IGigaAdapter {
    /// @dev there is no message to pay for on L1, so ETH that is sent along would be stuck in here
    error NoFeeOnL1();

    /// @param _gigaBridge: GigaBridge on this chain
    constructor(address _gigaBridge) AdapterLeaves(_gigaBridge) {}

    /**
     * @notice puts `_gigaLeaf` in the giga tree at `_gigaIndex`. Only the updater of that leaf can call this
     * jimjim: yeah naming issue, i need to go over this. the value set at the leaf is the gigaLeaf now
     * not localRoot, since we need gigaLeaf=hash(localRoot,edgeIndex,domain)
     */
    function updateLeaf(uint256 _gigaLeaf, uint256 _gigaIndex, uint256 _leafFreshness) external payable {
        if (msg.value != 0) revert NoFeeOnL1();
        // the chain of the updater is L1, so the block number in `NewGigaLeaf` is the one of this tx
        _updateLeaf(_gigaLeaf, _gigaIndex, _leafFreshness, block.number, msg.sender);
    }

    /// @notice straight from GigaBridge, it is on the same chain
    function rootHistory(uint256 _root)
        public
        view
        returns (IGigaBridge.RootType rootType, uint104 treeSize, uint104 _historyTreeSize)
    {
        return gigaBridge.rootHistory(_root);
    }

    /// @notice straight from GigaBridge, so this is always the newest one
    function historyRoot() public view returns (uint256) {
        return gigaBridge.historyRoot();
    }

    /// @notice straight from GigaBridge
    function historyTreeSize() public view returns (uint256) {
        return gigaBridge.historyTreeSize();
    }

    /// @notice gives `_receiver` a root the giga tree has or had, with its size and historyTreeSize, and the history
    /// root of right now. Anyone can call this, for any receiver
    function pushGigaRoot(address _receiver, uint256 _gigaRoot) external {
        (IGigaBridge.RootType _rootType, uint256 _treeSize, uint256 _historyTreeSize) = rootHistory(_gigaRoot);
        if (_rootType != IGigaBridge.RootType.GIGA_ROOT) revert UnknownGigaRoot(_gigaRoot);
        IGigaRootReceiver(_receiver).receiveGigaRoot(
            _gigaRoot,
            _treeSize,
            _historyTreeSize,
            historyRoot(),
            historyTreeSize()
        );
    }

    /// @notice gives `_receiver` a sync root from GigaBridge, with its size and historyTreeSize, and the history root
    /// of right now. Anyone can call this, for any receiver
    function pushSyncRoot(address _receiver, uint256 _syncRoot) external {
        (IGigaBridge.RootType _rootType, uint256 _treeSize, uint256 _historyTreeSize) = rootHistory(_syncRoot);
        if (_rootType != IGigaBridge.RootType.SYNC_ROOT) revert UnknownSyncRoot(_syncRoot);
        ISyncRootReceiver(_receiver).receiveSyncRoot(
            _syncRoot,
            _treeSize,
            _historyTreeSize,
            historyRoot(),
            historyTreeSize()
        );
    }

    /// @notice on L1 a message is one call: `_target` gets it right away, in the same tx. Anyone can call this.
    /// It always calls `receiveMessage`, so a message can never be mistaken for a root from `pushGigaRoot` or
    /// `pushSyncRoot`
    function sendMessage(address _target, bytes calldata _data) external payable {
        if (msg.value != 0) revert NoFeeOnL1();
        IMessageReceiver(_target).receiveMessage(msg.sender, _data);
    }
}
