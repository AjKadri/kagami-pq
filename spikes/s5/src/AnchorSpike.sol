// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

/// Spike-only stand-in for KeyLogAnchor.
contract AnchorSpike {
    address public immutable operator = msg.sender;
    uint256 public treeSize;
    bytes32 public root;

    event Anchored(uint256 treeSize, bytes32 root);

    function anchor(uint256 size, bytes32 newRoot) external {
        require(msg.sender == operator && size > treeSize, "bad anchor");
        (treeSize, root) = (size, newRoot);
        emit Anchored(size, newRoot);
    }
}
