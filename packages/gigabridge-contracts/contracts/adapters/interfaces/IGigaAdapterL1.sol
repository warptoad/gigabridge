// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev the part of an adapter that lives on L1, next to GigaBridge. Leaves are registered here, also the ones of
/// contracts on an L2: registering from the L2 would need a round trip, and that takes a week on an optimistic rollup.
/// For an L2 this is the L1 half of its adapter (AdapterCoreL1), for L1 itself it is L1Adapter
interface IGigaAdapterL1 {
    event LeafRegistered(address indexed owner, address indexed updater, uint256 indexed gigaIndex);
    event UpdaterSet(uint256 indexed gigaIndex, address indexed updater);
    event OwnerTransferred(uint256 indexed gigaIndex, address indexed owner);

    error OnlyOwner(uint256 gigaIndex, address inCorrectCaller);
    error OnlyUpdater(uint256 gigaIndex, address inCorrectCaller);

    /**
     * @notice registers a new leaf in the giga tree, its value is 0 until `_updater` updates it. Anyone can call this
     * @param _owner: an address on L1, the only one that can call `setUpdater` and `transferOwner` for this leaf
     * @param _updater: an address on the chain of this adapter, the only one that can change the leaf.
     * ex: on the adapter of Base it is an address on Base
     * @return _gigaIndex the index of the new leaf in the giga tree, the next free one
     */
    function register(address _owner, address _updater) external returns (uint256 _gigaIndex);

    /// @notice only the owner of `_gigaIndex` can call this
    function setUpdater(uint256 _gigaIndex, address _newUpdater) external;

    /// @notice only the owner of `_gigaIndex` can call this. address(0) = nobody, the updater can never change again
    function transferOwner(uint256 _gigaIndex, address _newOwner) external;

    /**
     * @notice sends a message to a contract on the chain of this adapter. The adapter over there calls
     * `IMessageReceiver(_target).receiveMessage(msg.sender, _data)`. Anyone can call this
     * @dev payable because most rollups want a fee for a message to the L2
     */
    function sendMessage(address _target, bytes calldata _data) external payable;

    function owners(uint256 _gigaIndex) external view returns (address);

    function updaters(uint256 _gigaIndex) external view returns (address);
}
