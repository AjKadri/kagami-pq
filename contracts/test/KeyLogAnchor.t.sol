// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {KeyLogAnchor} from "../src/KeyLogAnchor.sol";

/// The few Foundry cheatcodes used here, so the tests need no library.
interface Vm {
    function prank(address sender) external;
    function roll(uint256 blockNumber) external;
    function expectRevert(bytes calldata revertData) external;
    function expectRevert() external;
    function expectEmit(address emitter) external;
}

contract KeyLogAnchorTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    bytes32 constant LOG_ID = keccak256("log");
    bytes32 constant ROOT_A = keccak256("root a");
    bytes32 constant ROOT_B = keccak256("root b");
    bytes32 constant SIG = keccak256("signature");

    KeyLogAnchor anchorContract;

    event Anchored(uint256 indexed index, uint64 treeSize, bytes32 rootHash, bytes32 sthSigHash);

    function setUp() public {
        anchorContract = new KeyLogAnchor(LOG_ID);
    }

    function test_records_operator_and_log() public view {
        require(anchorContract.operator() == address(this), "operator");
        require(anchorContract.logId() == LOG_ID, "log id");
        require(anchorContract.count() == 0, "starts empty");
    }

    function test_rejects_an_empty_log_id() public {
        vm.expectRevert(abi.encodeWithSelector(KeyLogAnchor.EmptyValue.selector));
        new KeyLogAnchor(bytes32(0));
    }

    function test_anchors_a_head_and_emits_it() public {
        vm.roll(77);
        vm.expectEmit(address(anchorContract));
        emit Anchored(0, 10, ROOT_A, SIG);
        anchorContract.anchor(10, ROOT_A, SIG);
        KeyLogAnchor.Head memory h = anchorContract.latest();
        require(h.treeSize == 10 && h.rootHash == ROOT_A && h.sthSigHash == SIG && h.anchoredAtBlock == 77, "head");
    }

    function test_earlier_heads_stay_as_written() public {
        anchorContract.anchor(10, ROOT_A, SIG);
        anchorContract.anchor(25, ROOT_B, SIG);
        require(anchorContract.count() == 2, "count");
        require(anchorContract.headAt(0).treeSize == 10 && anchorContract.headAt(0).rootHash == ROOT_A, "first");
        require(anchorContract.latest().treeSize == 25 && anchorContract.latest().rootHash == ROOT_B, "latest");
    }

    function test_cannot_replace_the_root_of_a_size_already_anchored() public {
        anchorContract.anchor(10, ROOT_A, SIG);
        vm.expectRevert(abi.encodeWithSelector(KeyLogAnchor.TreeDidNotGrow.selector, 10, 10));
        anchorContract.anchor(10, ROOT_B, SIG);
    }

    function test_cannot_go_back_to_a_smaller_tree() public {
        anchorContract.anchor(10, ROOT_A, SIG);
        vm.expectRevert(abi.encodeWithSelector(KeyLogAnchor.TreeDidNotGrow.selector, 9, 10));
        anchorContract.anchor(9, ROOT_B, SIG);
    }

    function test_rejects_size_zero_and_empty_hashes() public {
        vm.expectRevert(abi.encodeWithSelector(KeyLogAnchor.TreeDidNotGrow.selector, 0, 0));
        anchorContract.anchor(0, ROOT_A, SIG);
        vm.expectRevert(abi.encodeWithSelector(KeyLogAnchor.EmptyValue.selector));
        anchorContract.anchor(1, bytes32(0), SIG);
        vm.expectRevert(abi.encodeWithSelector(KeyLogAnchor.EmptyValue.selector));
        anchorContract.anchor(1, ROOT_A, bytes32(0));
    }

    function testFuzz_only_the_operator_can_anchor(address stranger) public {
        if (stranger == address(this)) return;
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(KeyLogAnchor.NotOperator.selector));
        anchorContract.anchor(10, ROOT_A, SIG);
    }

    function testFuzz_sizes_only_grow(uint64 first, uint64 second) public {
        if (first == 0) return;
        anchorContract.anchor(first, ROOT_A, SIG);
        if (second <= first) vm.expectRevert(abi.encodeWithSelector(KeyLogAnchor.TreeDidNotGrow.selector, second, first));
        anchorContract.anchor(second, ROOT_B, SIG);
        require(anchorContract.headAt(0).rootHash == ROOT_A, "first head untouched");
    }

    function test_latest_reverts_when_nothing_is_anchored() public {
        vm.expectRevert(abi.encodeWithSelector(KeyLogAnchor.NothingAnchored.selector));
        anchorContract.latest();
    }

    function test_reading_past_the_end_reverts() public {
        vm.expectRevert();
        anchorContract.headAt(0);
    }
}
