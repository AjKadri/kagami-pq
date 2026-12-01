/** Reading the anchor contract. Needs no keys: anyone can run it. */
import type { Anchor } from "kagami-pq";
import { createPublicClient, defineChain, http, parseAbi, type Hex } from "viem";

export const EVM_RPC = process.env.QORE_EVM_RPC_URL ?? "https://evm-testnet.qore.host";
export const LOG_URL = process.env.LOG_URL ?? "https://kagami.ajkadri.dev/log";
export const qoreTestnet = defineChain({
  id: 9800,
  name: "QoreChain testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
});
export const pub = createPublicClient({ chain: qoreTestnet, transport: http() });

export const abi = parseAbi([
  "constructor(bytes32 logId_)",
  "function operator() view returns (address)",
  "function logId() view returns (bytes32)",
  "function count() view returns (uint256)",
  "function headAt(uint256 index) view returns ((uint64 treeSize, uint64 anchoredAtBlock, bytes32 rootHash, bytes32 sthSigHash))",
  "function anchor(uint64 treeSize, bytes32 rootHash, bytes32 sthSigHash)",
]);

/** Every head the contract holds, after checking it is for this log and written by this operator. */
export async function readAnchors(contract: Hex, expected: { logId: string; operator: string }): Promise<(Anchor & { anchoredAtBlock: number })[]> {
  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    pub.readContract({ address: contract, abi, functionName: functionName as never, args: args as never }) as Promise<T>;
  const [logId, operator, count] = await Promise.all([read<Hex>("logId"), read<Hex>("operator"), read<bigint>("count")]);
  if (logId.slice(2) !== expected.logId) throw new Error(`contract ${contract} anchors another log (${logId})`);
  if (operator.toLowerCase() !== expected.operator.toLowerCase()) throw new Error(`contract ${contract} is written by ${operator}, not the log operator`);
  const heads = [];
  for (let i = 0n; i < count; i++) {
    const h = await read<{ treeSize: bigint; anchoredAtBlock: bigint; rootHash: Hex; sthSigHash: Hex }>("headAt", [i]);
    heads.push({ treeSize: Number(h.treeSize), rootHash: h.rootHash.slice(2), sthSigHash: h.sthSigHash.slice(2), anchoredAtBlock: Number(h.anchoredAtBlock) });
  }
  return heads;
}
