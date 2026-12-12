// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaAdapterL1} from "./interfaces/IGigaAdapterL1.sol";

/**
 * @title GigaRegistrar
 * @notice lives on L1. Registers a leaf at every adapter for one address, in 1 tx, and tells that address on every
 * chain which giga index it got there. Made for a contract that has the same address on every chain, ex Warptoad.
 * ex: 3 adapters (L1, Base, Optimism) and the giga tree has 4 leaves. `register(warptoad)` gives warptoad leaf 4 at
 * the adapter of L1, 5 at Base's and 6 at Optimism's. `sendGigaIndexes` then messages "4" to warptoad on L1, "5" to
 * warptoad on Base and "6" to warptoad on Optimism.
 * What a contract knows when its adapter hands it such a message from this address:
 *   - it is the updater of that leaf
 *   - the updater can never change: this contract is the owner, and has no function that calls `setUpdater` or
 *     `transferOwner`
 *   - the leaf was 0 from the start, nobody else ever put a value in it
 *   - its leaves on the other chains are right next to it: registered in the same tx, so nobody got one in between
 * Anyone can call both functions, there is no owner or deployer in here.
 */
contract GigaRegistrar {
    /// @notice the L1 side adapter of every chain: L1Adapter, and the L1 half of every L2. Never changes
    IGigaAdapterL1[] public adapters;
    mapping(address updater => bool) public registered;
    /// @notice the giga index `updater` got at `adapters[0]`. At `adapters[i]` it got this + i
    mapping(address updater => uint256 gigaIndex) public firstGigaIndexes;

    /// @notice `updater` has every giga index from first to last, both included
    event Registered(address indexed updater, uint256 firstGigaIndex, uint256 lastGigaIndex);

    error NoAdapters();
    error DuplicateAdapter(address adapter);
    error AlreadyRegistered(address updater);
    error NotRegistered(address updater);
    error UnknownAdapter(uint256 adapterId);
    error NotConsecutive(uint256 adapterId, uint256 expectedGigaIndex, uint256 gigaIndex);
    error LengthMismatch(uint256 adapterIds, uint256 fees);
    error WrongFeeTotal(uint256 fees, uint256 msgValue);

    /// @param _adapters: the L1 side adapter of every chain, each one only once. Their place in this list is their
    /// adapter id in `sendGigaIndexes`
    constructor(address[] memory _adapters) {
        if (_adapters.length == 0) revert NoAdapters();
        for (uint256 i = 0; i < _adapters.length; i++) {
            // no duplicates, other wise 1 warptoad gets 2 different indexes
            // i dont see that being a huge problem, but claude wanted to do this. Can't hurt.
            for (uint256 j = 0; j < i; j++) {
                if (_adapters[j] == _adapters[i]) revert DuplicateAdapter(_adapters[i]);
            }
            adapters.push(IGigaAdapterL1(_adapters[i]));
        }
    }

    function adaptersLength() external view returns (uint256) {
        return adapters.length;
    }

    /**
     * @notice registers a leaf for `_updater` at every adapter. Anyone can call this, but only once per address:
     * a second batch of leaves for the same address would let 2 chains pick from different batches.
     * No message is sent here, see `sendGigaIndexes`
     * @param _updater: the address that can update those leaves, each one from the chain of its adapter
     */
    function register(address _updater) external returns (uint256 _firstGigaIndex, uint256 _lastGigaIndex) {
        if (registered[_updater]) revert AlreadyRegistered(_updater);
        registered[_updater] = true;
        for (uint256 i = 0; i < adapters.length; i++) {
            // this contract is the owner. Nothing in here uses that, so `_updater` stays the updater forever
            uint256 _gigaIndex = adapters[i].register(address(this), _updater);
            if (i == 0) _firstGigaIndex = _gigaIndex;
            // GigaBridge gives out the next free index and this is 1 tx, so this never happens. It is here because
            // `sendGigaIndexes` relies on it
            if (_gigaIndex != _firstGigaIndex + i) revert NotConsecutive(i, _firstGigaIndex + i, _gigaIndex);
        }
        _lastGigaIndex = _firstGigaIndex + adapters.length - 1;
        firstGigaIndexes[_updater] = _firstGigaIndex;
        emit Registered(_updater, _firstGigaIndex, _lastGigaIndex);
    }

    /// @notice the giga index `_updater` got at `adapters[_adapterId]`
    function gigaIndexOf(address _updater, uint256 _adapterId) public view returns (uint256) {
        if (!registered[_updater]) revert NotRegistered(_updater);
        if (_adapterId >= adapters.length) revert UnknownAdapter(_adapterId);
        return firstGigaIndexes[_updater] + _adapterId;
    }

    /**
     * @notice messages `_updater` its giga index, on the chain of every adapter in `_adapterIds`. Anyone can call
     * this, as often as needed and for any set of adapters.
     * ex: the fee for Base was too low and that message is stuck: call this again with only Base's adapter id and a
     * higher fee. A receiver that already has its giga index refuses the second message.
     * On L1 the message arrives in this tx. So this reverts when L1Adapter is picked and `_updater` is not deployed
     * there yet, or already has its giga index
     * @param _adapterIds: which adapters, by their place in `adapters`
     * @param _fees: what each of those adapters gets for its message to the L2, together exactly msg.value.
     * L1Adapter wants 0
     */
    function sendGigaIndexes(
        address _updater,
        uint256[] calldata _adapterIds,
        uint256[] calldata _fees
    ) external payable {
        if (_adapterIds.length != _fees.length) revert LengthMismatch(_adapterIds.length, _fees.length);
        uint256 _feeTotal;
        for (uint256 i = 0; i < _adapterIds.length; i++) {
            uint256 _gigaIndex = gigaIndexOf(_updater, _adapterIds[i]);
            _feeTotal += _fees[i];
            adapters[_adapterIds[i]].sendMessage{value: _fees[i]}(_updater, abi.encode(_gigaIndex));
        }
        // more than the fees would be stuck in here
        if (_feeTotal != msg.value) revert WrongFeeTotal(_feeTotal, msg.value);
    }
}
