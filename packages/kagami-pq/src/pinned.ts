/** SHA-256 of the testnet log's ML-DSA-87 public key. A log answering with another key is not this log. */
export const TESTNET_LOG_ID = "f7ae39e756b34002144f4547fd1b169553460f4343c07c1d1d9232d69f4fb48b";

/** The KeyLogAnchor contract on testnet EVM, and the only address that can write to it. */
export const TESTNET_ANCHOR: { contract: `0x${string}`; operator: `0x${string}` } = {
  contract: "0x34cff0d3356fd31feb50e69b45d5de5b9fbd4428",
  operator: "0x1Dd774b7b617d9ca362a5c71933549A28ec12bf7",
};
