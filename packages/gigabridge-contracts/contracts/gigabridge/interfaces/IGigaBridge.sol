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
    /// @dev thrown by the fat/skinny tree resolvers when asked for an id that is neither tree
    error UnknownTreeId(uint256 treeId);
    /// @dev createNewSyncTree: `leafIndex` is not higher than the index before it, `minLeafIndex` is the lowest it
    /// could have been. ex: [3, 3] and [5, 2]
    error LeafIndexNotAscending(uint256 leafIndex, uint256 minLeafIndex);
    /// @dev createNewSyncTree: got another amount of values than indexes
    error LeafsLengthMismatch(uint256 leafsValues, uint256 leafsIndexes);

    event LeafRegistered(address indexed owner, address indexed updater, uint256 indexed index);
    //event NewSyncTree(uint256[] leafValues, uint256[] leafIndexes);

    // event NewRoot(uint256 indexed root, uint256 depth, RootType rootType);
    // event NewRoot(uint256 indexed root, uint256 depth, RootType rootType, uint256 syncTreeCreationBlock); // syncTreeCreationBlock is here so you can find out what leafs it was made with by finding NewPendingSyncTree. This narrow down the search to one block and in most cases 1 event!


    enum RootType {
        NOT_A_ROOT, // mappings default to zero, this causes keys not set in rootHistory to default to NOT_A_ROOT
        GIGA_ROOT,
        SYNC_ROOT
    }

    struct RootData {
        RootType rootType;
        uint256 treeSize;
        uint256 treeDepth;
    }

    // functions
    function registerNewLeaf(uint256 _value, address _owner, address _updater) external returns (uint256 _root, uint256 _index);
    function updateLeaf(uint256 _value, uint256 _index, uint256 _leafTimeStamp) external returns (uint256 _root);
    function transferOwnerOfLeafIndex(uint256 _index, address _newOwner) external;
    function setUpdaterOfLeafIndex(uint256 _index, address _newUpdater) external;

    // state
    function gigaRoot() external view returns (uint256);
    // function syncTreesData(uint256 _syncTreeIndex) external view returns (uint256 nextLeafIndex, uint256 nextPendingLeafsIndex, uint256 pendingLeafIndexLength, uint256 creationBlock);
    function indexPerOwner(uint256 _index) external view returns (address);
    function indexPerUpdater(uint256 _index) external view returns (address);
    function leafTimeStamps(uint256 _index) external view returns (uint256);
    // the fields of RootData. A root that never existed gives NOT_A_ROOT and zeros
    function rootHistory(uint256 _root) external view returns (RootType rootType, uint256 treeSize, uint256 treeDepth);
}