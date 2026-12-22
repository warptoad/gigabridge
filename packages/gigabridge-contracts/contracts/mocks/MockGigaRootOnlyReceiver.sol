// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaRootReceiver} from "../adapters/interfaces/IGigaRootReceiver.sol";

/// @dev Test-only contract that only trusts giga roots: it has no `receiveSyncRoot`, so an adapter can not hand it a
/// sync root
contract MockGigaRootOnlyReceiver is IGigaRootReceiver {
    uint256 public gigaRoot;
    uint256 public gigaRootTreeSize;

    uint256 public gigaRootGigaCounter;

    function receiveGigaRoot(uint256 _gigaRoot, uint256 _treeSize, uint256 _gigaCounter) external {
        gigaRoot = _gigaRoot;
        gigaRootTreeSize = _treeSize;
        gigaRootGigaCounter = _gigaCounter;
    }
}
