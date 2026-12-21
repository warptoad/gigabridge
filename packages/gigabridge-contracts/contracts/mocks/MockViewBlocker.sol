// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaBlocker} from "../adapters/interfaces/IGigaBlocker.sol";

/// @dev Test-only blocker that only reads, like the one Warptoad will use: `isBlocked` is view here, the interface
/// allows that. Anyone can flip a giga index to blocked or back, or make every call fail
contract MockViewBlocker is IGigaBlocker {
    mapping(uint256 gigaIndex => bool) public blocked;
    /// @notice true = `isBlocked` reverts, ex a blocker with a bug
    bool public broken;

    error Broken();

    function setBlocked(uint256 _gigaIndex, bool _blocked) external {
        blocked[_gigaIndex] = _blocked;
    }

    function setBroken(bool _broken) external {
        broken = _broken;
    }

    function isBlocked(uint256 _gigaIndex, uint256, uint256, uint256) external view returns (bool) {
        if (broken) revert Broken();
        return blocked[_gigaIndex];
    }
}
