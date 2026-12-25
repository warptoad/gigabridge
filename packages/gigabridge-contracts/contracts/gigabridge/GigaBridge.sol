// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {
    FatIMTPoseidon2WriteStorage,
    FatIMTDataStorage
} from "@warptoad/fat-imt.sol/poseidon2/FatIMTPoseidon2WriteStorage.sol";
import {
    SkinnyIMTPoseidon2WriteEvent,
    SkinnyIMTDataEvent
} from "@warptoad/skinny-imt.sol/poseidon2/SkinnyIMTPoseidon2WriteEvent.sol";
import {
    SkinnyIMTPoseidon2WriteStorage,
    SkinnyIMTDataStorage
} from "@warptoad/skinny-imt.sol/poseidon2/SkinnyIMTPoseidon2WriteStorage.sol";
import {FatIMTPoseidon2Read} from "@warptoad/fat-imt.sol/poseidon2/FatIMTPoseidon2Read.sol";
import {SkinnyIMTPoseidon2Read} from "@warptoad/skinny-imt.sol/poseidon2/SkinnyIMTPoseidon2Read.sol";
import {LibPoseidon2Yul} from "poseidon2-evm/src/bn254/yul/LibPoseidon2Yul.sol";
import {IGigaBridge} from "./interfaces/IGigaBridge.sol";

import {SkinnyIMTReadableStorage} from "@warptoad/skinny-imt.sol/SkinnyIMTReadableStorage.sol";
import {FatIMTReadableStorage} from "@warptoad/fat-imt.sol/FatIMTReadableStorage.sol";
import {IIMTEvents} from "@warptoad/fat-imt.sol/interfaces/IIMTEvents.sol";

// NOTE: the leaf and root events (NewLeaf, RepeatedLeafs, UpdatedLeaf, NewRoot) come from fat-imt/skinny-imt, js
// syncs from those. All 3 trees emit them, the treeId in the event tells which one it is.
// The only events GigaBridge emits itself are LeafRegistered and RootAddedToHistory.
// TODO skinny-imt can run in memory, so tempSyncTree/syncTrees don't need to touch storage at all.

contract GigaBridge is IGigaBridge, SkinnyIMTReadableStorage, FatIMTReadableStorage, IIMTEvents {
    // the last input of a history leaf, see _addRootToHistory. The names in UTF-8
    uint256 private constant GIGA_ROOT_DOMAIN = 0x474947415f524f4f54; // "GIGA_ROOT"
    uint256 private constant SYNC_ROOT_DOMAIN = 0x53594e435f524f4f54; // "SYNC_ROOT"

    FatIMTDataStorage gigaTree;
    SkinnyIMTDataEvent syncTree; // resets after each tx, will be moved into memory in future version
    // insert only. Every root that goes in rootHistory is a leaf in here, see _addRootToHistory. So with only the
    // newest historyRoot you can prove that any giga root or sync root existed.
    // Its size is also how we tell which root is newer: every root in rootHistory remembers the size this tree had
    // right after that root went in, and adapters bridge that number over with the root. So a consuming contract can
    // tell which giga root is the most recent one, ex: Warptoad on an L2, where roots can arrive in another order than
    // they were made in. The first root gets 1, so 0 in rootHistory always means: not in there.
    // Sync roots go in here too, so the giga root of now can have a lower number than the size of this tree
    SkinnyIMTDataStorage historyTree;

    uint256 public gigaTreeId;
    uint256 public syncTreeId;
    uint256 public historyTreeId;

    // root type is stored here for consuming contract to distinguish between a syncRoot and a gigaRoot
    // size is here so merkle proofs can also be verified of which index they belong, 
    // this is because the leanIMT structure of the tree causes nodes to be hoisted up, 
    // causing leaves to exist on a higher level then their index suggest. Knowing the size you can calculate when this hoisting happens so you can deal with this and maintain correctness of that leaf index
    mapping(uint256 => RootData) public rootHistory; // used to check if a sync/gigaRoot has existed in the past
    
    // @TODO let the updater block leafs from being used in the syncTree
    // Proposal:
    //      - also store leafFresshness in leafHistory
    //      - updater also sets a "checker" that has veto right to block a _leafValue and/or _leafFreshness from being used in the sync tree
    //      - IChecker(indexPerBlocker).checkLeaf(_leafValue, _leafFreshness). then if false revert, not allowed to make a sync tree with this       
    // warptoad probably does not need this, it does need to block message when a rollup updates, but that is something the adapter needs to do
    // so a localRoot never even reaches the gigaBridge
    mapping(uint256 _gigaIndex => mapping(uint256 _leafValue => bool _exists)) public leafHistory; 
    // the leafFreshness of the value that is in the giga tree now, see updateLeaf. A new leaf starts at 0
    mapping(uint256 => uint256) public leafFreshness; // index => leafFreshness

    // TODO rename these. maybe just owners
    mapping(uint256 => address) public indexPerOwner;
    mapping(uint256 => address) public indexPerUpdater;

    constructor() {
        gigaTreeId = FatIMTPoseidon2WriteStorage.init(gigaTree);
        syncTreeId = SkinnyIMTPoseidon2WriteEvent.init(syncTree);
        historyTreeId = SkinnyIMTPoseidon2WriteStorage.init(historyTree);
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(FatIMTReadableStorage, SkinnyIMTReadableStorage)
        returns (bool)
    {
        // this calls FatIMTReadableStorage.supportsInterface(), which contains a super in it as well which then will
        // call the skinny variant since it is also inherited
        return super.supportsInterface(interfaceId);
    }

    function _getFatStorageTree(uint256 _treeId) internal view override returns (FatIMTDataStorage storage) {
        if (_treeId != gigaTreeId) revert UnknownTreeId(_treeId);
        return gigaTree;
    }

    /// @dev for getSkinnyLeaves, only the history tree stores its leaves
    function _getSkinnyStorageTree(uint256 _treeId) internal view override returns (SkinnyIMTDataStorage storage) {
        if (_treeId != historyTreeId) revert UnknownTreeId(_treeId);
        return historyTree;
    }

    /// @dev for the other skinny readers (root, size, depth, side nodes), those work for both skinny trees
    function _getSkinnyEventTree(uint256 _treeId) internal view override returns (SkinnyIMTDataEvent storage) {
        if (_treeId == historyTreeId) return historyTree.treeData;
        if (_treeId != syncTreeId) revert UnknownTreeId(_treeId);
        return syncTree;
    }

    function gigaRoot() public view returns (uint256) {
        return FatIMTPoseidon2Read.root(gigaTree.treeData);
    }

    function historyRoot() public view returns (uint256) {
        return SkinnyIMTPoseidon2Read.root(historyTree.treeData);
    }

    function historyTreeSize() public view returns (uint256) {
        return historyTree.treeData.size;
    }

    function registerNewLeaf(uint256 _gigaLeaf, address _owner, address _updater)
        public
        override
        returns (uint256, uint256)
    {
        // insert leaf
        (uint256 _root, uint256 _gigaIndex) = FatIMTPoseidon2WriteStorage.insert(gigaTree, _gigaLeaf);
        leafHistory[_gigaIndex][_gigaLeaf] = true;
        emit LeafRegistered(_owner, _updater, _gigaIndex);

        // track owner ship
        indexPerOwner[_gigaIndex] = _owner;
        indexPerUpdater[_gigaIndex] = _updater;

        // update root
        _addRootToHistory(_root, RootType.GIGA_ROOT, gigaTree.treeData.size);
        return (_root, _gigaIndex);
    }

    /**
     * @param _leafFreshness: a number that says how recent `_gigaLeaf` is. It can be any number that never goes down,
     * the updater picks: the size of an insert only tree, a counter, a block number, etc.
     * A `_gigaLeaf` with a lower leafFreshness than the leaf has now is stale: it does not stay in the giga tree, but
     * a sync tree can use it. The same leafFreshness is not stale, so pass the same one every time if you have no
     * such number. ex: always 0, then every update goes in
     * @return _root the root the giga tree has after this call. For a stale `_gigaLeaf` that is the root it had before
     */
    function updateLeaf(uint256 _gigaLeaf, uint256 _gigaIndex, uint256 _leafFreshness) public override returns (uint256 _root) {
        require(indexPerUpdater[_gigaIndex] == msg.sender, "msg.sender is not an authorized updater for this _gigaIndex");

        bool _isStale = _leafFreshness < leafFreshness[_gigaIndex];
        if (_isStale) {
            // a stale leaf goes in the tree, and the current leaf is put back right after it. So the whole update is
            // done twice. That way the imt lib emits its normal events for both, and js can sync it like any update.
            // This can be optimized away by replaying those events here and storing the state in a very custom way.
            // Not chosen: that makes maintaining GigaBridge together with updates of the skinny/fat imt libs a
            // nightmare.
            uint256 _currentGigaLeaf = gigaTree.leaves[_gigaIndex];
            // the root in between is a SYNC_ROOT: it holds a leaf that was already old when it got here.
            // The current giga root goes in rootHistory again right after it, so it is still the newest root
            _updateLeaf(_gigaLeaf, _gigaIndex, RootType.SYNC_ROOT);
            _root = _updateLeaf(_currentGigaLeaf, _gigaIndex, RootType.GIGA_ROOT);
        } else {
            leafFreshness[_gigaIndex] = _leafFreshness;
            _root = _updateLeaf(_gigaLeaf, _gigaIndex, RootType.GIGA_ROOT);
        }
    }

    /// @dev puts `_gigaLeaf` in the giga tree and in leafHistory, and the root that gives in rootHistory as `_rootType`
    function _updateLeaf(uint256 _gigaLeaf, uint256 _gigaIndex, RootType _rootType) internal returns (uint256 _root) {
        // update leaf
        (_root,) = FatIMTPoseidon2WriteStorage.update(gigaTree, _gigaLeaf, _gigaIndex);
        leafHistory[_gigaIndex][_gigaLeaf] = true;

        // update root
        _addRootToHistory(_root, _rootType, gigaTree.treeData.size);
    }

    /**
     * @dev puts `_root` in the history tree, and in rootHistory stamped with the size the history tree has after that.
     * Those 2 always happen together, so the stamp says when `_root` last went in the history tree.
     * A GIGA_ROOT always goes in. ex: the giga tree gets a root it had before, then that root gets a new stamp.
     * A SYNC_ROOT goes in when the root is new or a sync root already, then it gets a new stamp too.
     * A SYNC_ROOT never touches a giga root: it stays a giga root, keeps its stamp, and no leaf is added.
     * ex: without that, anyone could make a sync tree with the leaves of an old giga root, and that old giga root
     * would look like the most recent one
     *
     * The leaf in the history tree is:
     * h(_root, _treeSize - 1, "GIGA_ROOT" or "SYNC_ROOT"). So a proof against historyRoot also proves the type of the
     * root and its edge index (the index of its last leaf), and a leaf can not be confused with an internal node.
     * The same root can be in there more than once. ex: the giga tree goes root A -> B -> A, that is 3 leaves
     */
    function _addRootToHistory(uint256 _root, RootType _rootType, uint256 _treeSize) internal {
        // put in gigaRoot? Yes alway put it in, even if it mean overwritting
        // Or write if root in history is not GIGA_ROOT. So if it is not there or if it is a syncRoot
        if (_rootType == RootType.GIGA_ROOT || rootHistory[_root].rootType != RootType.GIGA_ROOT) {
            // _treeSize is never 0: both callers for the giga tree just wrote a leaf, and an empty sync tree reverts
            uint256 _domain = _rootType == RootType.GIGA_ROOT ? GIGA_ROOT_DOMAIN : SYNC_ROOT_DOMAIN;
            uint256 _historyLeaf = LibPoseidon2Yul.hash_3(_root, _treeSize - 1, _domain);
            (, uint256 _historyIndex) = SkinnyIMTPoseidon2WriteStorage.insert(historyTree, _historyLeaf);
            // a hack to get tree size without an expensive storage lookup
            uint256 _historyTreeSize = _historyIndex + 1;

            rootHistory[_root] = RootData({
                rootType: _rootType,
                treeSize: uint104(_treeSize),
                historyTreeSize: uint104(_historyTreeSize)
            });
            emit RootAddedToHistory(_root, _rootType, _treeSize, _historyTreeSize);
        }
    }

    function createNewSyncTree(uint256[] calldata _leafsValues, uint256[] calldata _leafsIndexes) public {
        if (_leafsValues.length != _leafsIndexes.length) {
            revert LeafsLengthMismatch(_leafsValues.length, _leafsIndexes.length);
        }
        if (_leafsValues.length == 0) revert EmptySyncTree();

        uint256 _nextLeafIndex = 0; // the index the next inserted leaf lands on, ex: 0 on an empty tree
        uint256 _runStart = 0; // where the run of consecutive leafs we are gathering starts in _leafsValues
        for (uint256 i = 0; i < _leafsValues.length; i++) {
            uint256 leafIndex = _leafsIndexes[i];
            uint256 leafValue = _leafsValues[i];
            // you cant just make something up
            require(leafHistory[leafIndex][leafValue], "one or more leaf values never existed at provided index.");
            // indexes have to go up, so every leaf lands on its own index. This also catches the same index twice
            if (leafIndex < _nextLeafIndex) revert LeafIndexNotAscending(leafIndex, _nextLeafIndex);
            // detect if there is a gap, insert all leaves before the gap, then fill the gap with zeros with insertManyRepeated
            if (leafIndex > _nextLeafIndex) {
                // check if there are consecutive leaves to insert before we fill the gap
                if (i - _runStart > 1) {
                    SkinnyIMTPoseidon2WriteEvent.insertMany(syncTree, _leafsValues[_runStart:i]);
                    // if it is only one leaf before the gap, do only insert to save gas
                } else if (i - _runStart == 1) {
                    SkinnyIMTPoseidon2WriteEvent.insert(syncTree, _leafsValues[_runStart]);
                }
                _runStart = i;

                // fill our gap
                SkinnyIMTPoseidon2WriteEvent.insertManyRepeated(syncTree, 0, leafIndex - _nextLeafIndex);
            }
            _nextLeafIndex = leafIndex + 1;
        }

        // insert last batch of leaves
        if (_leafsValues.length - _runStart > 1) {
            SkinnyIMTPoseidon2WriteEvent.insertMany(syncTree, _leafsValues[_runStart:]);
        } else if (_leafsValues.length - _runStart == 1) {
            SkinnyIMTPoseidon2WriteEvent.insert(syncTree, _leafsValues[_runStart]);
        }

        uint256 _root = SkinnyIMTPoseidon2Read.root(syncTree);
        // the stamp of a sync root says when it was made, nothing about the leafFreshness of its leaves.
        // The same sync root made again later gets a new stamp
        _addRootToHistory(_root, RootType.SYNC_ROOT, syncTree.size);
        SkinnyIMTPoseidon2WriteEvent.reset(syncTree);
    }

    function transferOwnerOfLeafIndex(uint256 _gigaIndex, address _newOwner) public override {
        require(indexPerOwner[_gigaIndex] == msg.sender, "msg.sender is not the owner this _gigaIndex");
        indexPerOwner[_gigaIndex] = _newOwner;
    }

    /**
     * @param _leafFreshness: the leafFreshness the leaf has from now on, the value of the leaf stays. The new updater
     * can count in another way than the old one, so the owner says where it starts.
     * ex: the old updater was a tree of 500 leaves, the new one is an empty tree: 0. With 500 left in here the first
     * 500 updates of the new tree would be stale
     */
    function setUpdaterOfLeafIndex(uint256 _gigaIndex, address _newUpdater, uint256 _leafFreshness) public override {
        require(indexPerOwner[_gigaIndex] == msg.sender, "msg.sender is not the owner this _gigaIndex");
        indexPerUpdater[_gigaIndex] = _newUpdater;
        leafFreshness[_gigaIndex] = _leafFreshness;
    }
}
