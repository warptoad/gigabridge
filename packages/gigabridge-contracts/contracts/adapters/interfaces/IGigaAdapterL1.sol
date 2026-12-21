// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev the part of an adapter that lives on L1, next to GigaBridge. Leaves are registered here, also the ones of
/// contracts on an L2: registering from the L2 would need a round trip, and that takes a week on an optimistic rollup.
/// For an L2 this is the L1 half of its adapter (AdapterCoreL1), for L1 itself it is L1Adapter
interface IGigaAdapterL1 {
    event LeafRegistered(address indexed owner, address indexed updater, uint256 indexed gigaIndex, address blocker);
    event UpdaterSet(uint256 indexed gigaIndex, address indexed updater, uint256 leafFreshness);
    event BlockerSet(uint256 indexed gigaIndex, address indexed blocker);
    event OwnerTransferred(uint256 indexed gigaIndex, address indexed owner);
    /**
     * @notice a giga leaf from the updater of `gigaIndex` went to GigaBridge. Also emitted for a stale one, that
     * does not stay in the giga tree: a sync tree can still use it.
     * @param leafFreshness: what the updater gave it, see `IGigaAdapter.updateLeaf`
     * @param l2BlockNumber: the block the updater called `updateLeaf` in, on its own chain. The adapter over there
     * adds it, not the updater. It is a hint for an sdk, nothing checks it.
     * ex: to find what Warptoad on Base put in this giga leaf, get its events on Base up to this block.
     * On L1Adapter it is the block of this event itself
     */
    event NewGigaLeaf(uint256 indexed gigaIndex, uint256 indexed gigaLeaf, uint256 leafFreshness, uint256 indexed l2BlockNumber);

    error OnlyOwner(uint256 gigaIndex, address inCorrectCaller);
    error OnlyUpdater(uint256 gigaIndex, address inCorrectCaller);
    /// @dev `blocker` said no to a giga leaf for `gigaIndex`
    error Blocked(uint256 gigaIndex, address blocker);

    /**
     * @notice registers a new leaf in the giga tree, its value is 0 until `_updater` updates it. Anyone can call this
     * @param _owner: an address on L1, the only one that can call `setUpdater`, `setBlocker` and `transferOwner` for
     * this leaf. address(0) = nobody, the updater and blocker of the leaf can never change
     * @param _updater: an address on the chain of this adapter, the only one that can change the leaf.
     * ex: on the adapter of Base it is an address on Base
     * @param _blocker: a contract on L1 that can stop giga leaves for this leaf, see IGigaBlocker. address(0) = no
     * blocker: nothing is called, every giga leaf of the updater goes to GigaBridge
     * @return _gigaIndex the index of the new leaf in the giga tree, the next free one
     */
    function register(address _owner, address _updater, address _blocker) external returns (uint256 _gigaIndex);

    /**
     * @notice only the owner of `_gigaIndex` can call this
     * @param _leafFreshness: the leafFreshness the leaf has from now on, the value of the leaf stays. The new updater
     * can count in another way than the old one, so the owner says where it starts.
     * ex: the old updater was a tree of 500 leaves, the new one is an empty tree: 0. With 500 left at GigaBridge the
     * first 500 updates of the new tree would be stale
     */
    function setUpdater(uint256 _gigaIndex, address _newUpdater, uint256 _leafFreshness) external;

    /// @notice only the owner of `_gigaIndex` can call this. address(0) = no blocker from now on
    function setBlocker(uint256 _gigaIndex, address _newBlocker) external;

    /// @notice only the owner of `_gigaIndex` can call this. address(0) = nobody, the updater and blocker can never
    /// change again
    function transferOwner(uint256 _gigaIndex, address _newOwner) external;

    /**
     * @notice sends a message to a contract on the chain of this adapter. The adapter over there calls
     * `IMessageReceiver(_target).receiveMessage(msg.sender, _data)`. Anyone can call this
     * @dev payable because most rollups want a fee for a message to the L2
     */
    function sendMessage(address _target, bytes calldata _data) external payable;

    function owners(uint256 _gigaIndex) external view returns (address);

    function updaters(uint256 _gigaIndex) external view returns (address);

    function blockers(uint256 _gigaIndex) external view returns (address);
}
