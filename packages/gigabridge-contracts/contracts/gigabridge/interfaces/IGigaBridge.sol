// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IGigaBridge {

    struct PendingLeaf {
        uint256 value;
        uint256 index;
    }

    struct SyncTreeData {
        uint256 prevLeafIndex;
        uint256 nextPendingLeafsIndex;
        uint256 amountLeafs;
        uint256 creationBlock;
    }
    /// @dev thrown by the fat/skinny tree resolvers when asked for an id that is none of their trees
    error UnknownTreeId(uint256 treeId);
    /// @dev createNewSyncTree: `leafIndex` is not higher than the index before it, `minLeafIndex` is the lowest it
    /// could have been. ex: [3, 3] and [5, 2]
    error LeafIndexNotAscending(uint256 leafIndex, uint256 minLeafIndex);
    /// @dev createNewSyncTree: got another amount of values than indexes
    error LeafsLengthMismatch(uint256 leafsValues, uint256 leafsIndexes);
    /// @dev createNewSyncTree: got no leaves at all, a tree without leaves has no root
    error EmptySyncTree();

    event LeafRegistered(address indexed owner, address indexed updater, uint256 indexed index);
    /**
     * @notice a giga root or sync root went in rootHistory, and in the history tree as a leaf. The history tree emits
     * its own NewLeaf for it too, but that one only has the hash. This one has what is in the hash
     * @param root: the giga root or sync root
     * @param rootType: GIGA_ROOT or SYNC_ROOT
     * @param treeSize: amount of leaves the giga/sync tree had at `root`
     * @param historyTreeSize: amount of leaves the history tree has with this one in it, so the leaf is at index
     * historyTreeSize - 1. The same root can go in more than once, every time gives another event
     */
    event RootAddedToHistory(uint256 indexed root, RootType indexed rootType, uint256 treeSize, uint256 indexed historyTreeSize);
    //event NewSyncTree(uint256[] leafValues, uint256[] leafIndexes);

    // event NewRoot(uint256 indexed root, uint256 depth, RootType rootType);
    // event NewRoot(uint256 indexed root, uint256 depth, RootType rootType, uint256 syncTreeCreationBlock); // syncTreeCreationBlock is here so you can find out what leafs it was made with by finding NewPendingSyncTree. This narrow down the search to one block and in most cases 1 event!


    enum RootType {
        NOT_A_ROOT, // mappings default to zero, this causes keys not set in rootHistory to default to NOT_A_ROOT
        GIGA_ROOT,
        SYNC_ROOT
    }

    // all 3 fit in one storage slot (8 + 104 + 104 = 216 bits), that is why the 2 numbers are not uint256.
    // Both the same size: every leaf in a tree took at least one count, so treeSize is never higher than gigaCounter
    struct RootData {
        RootType rootType;
        uint104 treeSize; // amount of leaves. The depth of the tree follows from it: the smallest where 2^depth >= treeSize
        uint104 gigaCounter; // the count the giga tree was at when this root was put in rootHistory, see `gigaCounter`
    }

    // functions
    function registerNewLeaf(uint256 _gigaLeaf, address _owner, address _updater) external returns (uint256 _root, uint256 _gigaIndex);
    function updateLeaf(uint256 _gigaLeaf, uint256 _gigaIndex, uint256 _leafFreshness) external returns (uint256 _root);
    function transferOwnerOfLeafIndex(uint256 _gigaIndex, address _newOwner) external;
    function setUpdaterOfLeafIndex(uint256 _gigaIndex, address _newUpdater, uint256 _leafFreshness) external;

    // state
    function gigaRoot() external view returns (uint256);
    // the root of the history tree: every giga root and sync root that went in rootHistory is a leaf in there.
    // It is not in rootHistory itself. 0 when there are no leaves yet
    function historyRoot() external view returns (uint256);
    // amount of leaves in the history tree, it only goes up. Of 2 history roots the one with the higher size is newer
    function historyTreeSize() external view returns (uint256);
    // function syncTreesData(uint256 _syncTreeIndex) external view returns (uint256 nextLeafIndex, uint256 nextPendingLeafsIndex, uint256 pendingLeafIndexLength, uint256 creationBlock);
    function indexPerOwner(uint256 _gigaIndex) external view returns (address);
    function indexPerUpdater(uint256 _gigaIndex) external view returns (address);
    function leafFreshness(uint256 _gigaIndex) external view returns (uint256);
    // counts the updates of the giga tree: +1 on every registerNewLeaf and updateLeaf. Starts at 1
    function gigaCounter() external view returns (uint104);
    // the fields of RootData. A root that never existed gives NOT_A_ROOT, 0 and 0
    function rootHistory(uint256 _root) external view returns (RootType rootType, uint104 treeSize, uint104 gigaCounter);
}