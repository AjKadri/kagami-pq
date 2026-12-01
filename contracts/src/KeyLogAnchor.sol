// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

/// @title KeyLogAnchor
/// @notice Public, append-only record of the tree heads of one KagamiPQ key log.
///         Once a head is here, the log operator cannot later serve a history
///         that disagrees with it without anyone being able to show it.
/// @dev The contract does not verify the log's ML-DSA-87 signature or Merkle
///      consistency; the R4 checker does both off chain. What the contract
///      guarantees: only the operator writes, sizes only grow, and nothing that
///      was written can be changed or removed.
contract KeyLogAnchor {
    struct Head {
        uint64 treeSize;
        uint64 anchoredAtBlock;
        bytes32 rootHash;
        /// sha256 of the log's signature over this head.
        bytes32 sthSigHash;
    }

    address public immutable operator;
    /// sha256 of the log's ML-DSA-87 public key.
    bytes32 public immutable logId;

    Head[] private heads;

    event Anchored(uint256 indexed index, uint64 treeSize, bytes32 rootHash, bytes32 sthSigHash);

    error NotOperator();
    error TreeDidNotGrow(uint64 treeSize, uint64 lastTreeSize);
    error EmptyValue();
    error NothingAnchored();

    constructor(bytes32 logId_) {
        if (logId_ == bytes32(0)) revert EmptyValue();
        operator = msg.sender;
        logId = logId_;
    }

    function anchor(uint64 treeSize, bytes32 rootHash, bytes32 sthSigHash) external {
        if (msg.sender != operator) revert NotOperator();
        if (rootHash == bytes32(0) || sthSigHash == bytes32(0)) revert EmptyValue();
        uint64 last = heads.length == 0 ? 0 : heads[heads.length - 1].treeSize;
        if (treeSize <= last) revert TreeDidNotGrow(treeSize, last);
        heads.push(Head(treeSize, uint64(block.number), rootHash, sthSigHash));
        emit Anchored(heads.length - 1, treeSize, rootHash, sthSigHash);
    }

    function count() external view returns (uint256) {
        return heads.length;
    }

    function headAt(uint256 index) external view returns (Head memory) {
        return heads[index];
    }

    function latest() external view returns (Head memory) {
        if (heads.length == 0) revert NothingAnchored();
        return heads[heads.length - 1];
    }
}
