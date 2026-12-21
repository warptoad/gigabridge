// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IGigaAdapterL1} from "./interfaces/IGigaAdapterL1.sol";

/**
 * @title GigaRegistrar
 * This contract achieves 2 things. 
 * - Registering giga leaves in bulk.
 * - Ensuring updater contracts can point to a clean consecutive range.
 * 
 * GigaBridge adapters allow for any config to be registered more than once
 * You can just ask "what index is my config at", but in permissionless deployments (warptoad deployement ceremony),
 * A griefer can register everything multiple times and point to inconvienient indexes that leave gaps
 * Which is an issue since warptoad checks the gigaIndex within a range, in order to support practiaclly infinite rollups
 * 
 * So we just do mapping(hash(config), 
 * 
 * claudes overely wordy explanation:
 * @notice lives on L1. Registers a leaf at every adapter with the same owner, updater and blocker, in 1 tx, and tells
 * that updater on every chain which giga index it got there. Made for a contract that has the same address on every
 * chain, ex Warptoad.
 * ex: 3 adapters (L1, Base, Optimism) and the giga tree has 4 leaves. `register(address(0), warptoad, blocker)` gives
 * warptoad leaf 4 at the adapter of L1, 5 at Base's and 6 at Optimism's. `sendGigaIndexes` then messages "4" to
 * warptoad on L1, "5" to warptoad on Base and "6" to warptoad on Optimism.
 * Anyone can call both functions, for any owner, updater and blocker. So a message from this contract only says
 * something together with its config hash: `keccak256(abi.encode(owner, updater, blocker))`, see `configHashOf`.
 * The receiver has to compare that hash to the one it expects.
 * ex: Warptoad keeps `keccak256(abi.encode(address(0), address(this), blocker))` from its constructor and refuses a
 * message with another hash.
 * What a contract knows when its adapter hands it a message from this address with the hash it expects:
 *   - the leaf was registered with exactly that owner, updater and blocker
 *   - with address(0) as owner they can never change: nobody can call `setUpdater`, `setBlocker` or `transferOwner`.
 *     Any other owner can have changed them since
 *   - the leaf was 0 from the start, nobody else ever put a value in it
 *   - its leaves on the other chains are right next to it and have the same config: registered in the same tx, so
 *     nobody got one in between
 * There is no owner or deployer in here.
 */
contract GigaRegistrar {
    /// @notice the L1 side adapter of every chain: L1Adapter, and the L1 half of every L2. Never changes
    IGigaAdapterL1[] public adapters;
    mapping(bytes32 configHash => bool) public registered;
    /// @notice the giga index that config got at `adapters[0]`. At `adapters[i]` it got this + i
    mapping(bytes32 configHash => uint256 gigaIndex) public firstGigaIndexes;

    /// @notice the leaves from first to last, both included, were registered with this owner, updater and blocker
    event Registered(
        bytes32 indexed configHash,
        address indexed owner,
        address indexed updater,
        address blocker,
        uint256 firstGigaIndex,
        uint256 lastGigaIndex
    );

    error NoAdapters();
    error DuplicateAdapter(address adapter);
    error AlreadyRegistered(bytes32 configHash);
    error NotRegistered(bytes32 configHash);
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

    /// @notice what a registration is known by in here, and what goes in the message of `sendGigaIndexes`
    function configHashOf(address _owner, address _updater, address _blocker) public pure returns (bytes32) {
        return keccak256(abi.encode(_owner, _updater, _blocker));
    }

    /**
     * @notice registers a leaf at every adapter, all with this owner, updater and blocker. Anyone can call this, but
     * only once per config: a second batch of leaves for the same config would let 2 chains pick from different
     * batches. Another config gets its own leaves.
     * ex: someone registers Warptoad with a wrong blocker. That changes nothing for Warptoad: the right config can
     * still be registered, and Warptoad refuses the message of the wrong one.
     * No message is sent here, see `sendGigaIndexes`
     * @param _owner: an address on L1, see `IGigaAdapterL1.register`. address(0) = the config can never change
     * @param _updater: the address that can update those leaves, each one from the chain of its adapter
     * @param _blocker: a contract on L1 that can stop the giga leaves of all those leaves, see IGigaBlocker.
     * address(0) = no blocker
     */
    function register(
        address _owner,
        address _updater,
        address _blocker
    ) external returns (uint256 _firstGigaIndex, uint256 _lastGigaIndex) {
        bytes32 _configHash = configHashOf(_owner, _updater, _blocker);
        if (registered[_configHash]) revert AlreadyRegistered(_configHash);
        registered[_configHash] = true;
        for (uint256 i = 0; i < adapters.length; i++) {
            uint256 _gigaIndex = adapters[i].register(_owner, _updater, _blocker);
            if (i == 0) _firstGigaIndex = _gigaIndex;
            // GigaBridge gives out the next free index and this is 1 tx, so this never happens. It is here because
            // `sendGigaIndexes` relies on it
            if (_gigaIndex != _firstGigaIndex + i) revert NotConsecutive(i, _firstGigaIndex + i, _gigaIndex);
        }
        _lastGigaIndex = _firstGigaIndex + adapters.length - 1;
        firstGigaIndexes[_configHash] = _firstGigaIndex;
        emit Registered(_configHash, _owner, _updater, _blocker, _firstGigaIndex, _lastGigaIndex);
    }

    /// @notice the giga index the config with `_configHash` got at `adapters[_adapterId]`
    function gigaIndexOf(bytes32 _configHash, uint256 _adapterId) public view returns (uint256) {
        if (!registered[_configHash]) revert NotRegistered(_configHash);
        if (_adapterId >= adapters.length) revert UnknownAdapter(_adapterId);
        return firstGigaIndexes[_configHash] + _adapterId;
    }

    /**
     * @notice messages `_updater` its giga index and config hash, on the chain of every adapter in `_adapterIds`.
     * The message is `abi.encode(gigaIndex, configHash)`. Anyone can call this, as often as needed and for any set
     * of adapters.
     * ex: the fee for Base was too low and that message is stuck: call this again with only Base's adapter id and a
     * higher fee. A receiver that already has its giga index refuses the second message.
     * On L1 the message arrives in this tx. So this reverts when L1Adapter is picked and `_updater` is not deployed
     * there yet, or refuses the message
     * @param _owner _updater _blocker: the config that was registered, the same 3 as in `register`
     * @param _adapterIds: which adapters, by their place in `adapters`
     * @param _fees: what each of those adapters gets for its message to the L2, together exactly msg.value.
     * L1Adapter wants 0
     */
    function sendGigaIndexes(
        address _owner,
        address _updater,
        address _blocker,
        uint256[] calldata _adapterIds,
        uint256[] calldata _fees
    ) external payable {
        if (_adapterIds.length != _fees.length) revert LengthMismatch(_adapterIds.length, _fees.length);
        bytes32 _configHash = configHashOf(_owner, _updater, _blocker);
        uint256 _feeTotal;
        for (uint256 i = 0; i < _adapterIds.length; i++) {
            uint256 _gigaIndex = gigaIndexOf(_configHash, _adapterIds[i]);
            _feeTotal += _fees[i];
            adapters[_adapterIds[i]].sendMessage{value: _fees[i]}(_updater, abi.encode(_gigaIndex, _configHash));
        }
        // more than the fees would be stuck in here
        if (_feeTotal != msg.value) revert WrongFeeTotal(_feeTotal, msg.value);
    }
}
