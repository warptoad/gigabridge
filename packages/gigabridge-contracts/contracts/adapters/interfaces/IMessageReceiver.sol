// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev a contract that gets messages from L1 through an adapter. It looks the same on every chain, the adapter hides
/// how the rollup passes the message
interface IMessageReceiver {
    /**
     * @notice called by the adapter of this chain when a message from L1 arrives, see `IGigaAdapterL1.sendMessage`.
     * The receiver has to check itself that `msg.sender` is the adapter it trusts, and that `_l1Sender` is who it
     * wants messages from
     * @param _l1Sender: the address on L1 that sent the message
     * @param _data: what it sent
     */
    function receiveMessage(address _l1Sender, bytes calldata _data) external;
}
