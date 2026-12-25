// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaRootReceiver} from "../adapters/interfaces/IGigaRootReceiver.sol";
import {ISyncRootReceiver} from "../adapters/interfaces/ISyncRootReceiver.sol";
import {IMessageReceiver} from "../adapters/interfaces/IMessageReceiver.sol";

/// @dev Test-only contract that takes everything an adapter can hand out: giga roots, sync roots and messages.
/// It remembers the last one of each and which adapter handed it over. It checks nothing, a real receiver has to
/// check that `msg.sender` is the adapter it trusts
contract MockReceiver is IGigaRootReceiver, ISyncRootReceiver, IMessageReceiver {
    address public gigaRootAdapter;
    uint256 public gigaRoot;
    uint256 public gigaRootTreeSize;
    uint256 public gigaRootHistoryTreeSize;

    address public syncRootAdapter;
    uint256 public syncRoot;
    uint256 public syncRootTreeSize;
    uint256 public syncRootHistoryTreeSize;

    // comes with every giga root and every sync root
    uint256 public latestHistoryRoot;
    uint256 public latestHistoryTreeSize;

    address public messageAdapter;
    address public l1Sender;
    bytes public data;

    function receiveGigaRoot(
        uint256 _gigaRoot,
        uint256 _treeSize,
        uint256 _historyTreeSize,
        uint256 _latestHistoryRoot,
        uint256 _latestHistoryTreeSize
    ) external {
        gigaRootAdapter = msg.sender;
        gigaRoot = _gigaRoot;
        gigaRootTreeSize = _treeSize;
        gigaRootHistoryTreeSize = _historyTreeSize;
        latestHistoryRoot = _latestHistoryRoot;
        latestHistoryTreeSize = _latestHistoryTreeSize;
    }

    function receiveSyncRoot(
        uint256 _syncRoot,
        uint256 _treeSize,
        uint256 _historyTreeSize,
        uint256 _latestHistoryRoot,
        uint256 _latestHistoryTreeSize
    ) external {
        syncRootAdapter = msg.sender;
        syncRoot = _syncRoot;
        syncRootTreeSize = _treeSize;
        syncRootHistoryTreeSize = _historyTreeSize;
        latestHistoryRoot = _latestHistoryRoot;
        latestHistoryTreeSize = _latestHistoryTreeSize;
    }

    function receiveMessage(address _l1Sender, bytes calldata _data) external {
        messageAdapter = msg.sender;
        l1Sender = _l1Sender;
        data = _data;
    }
}
