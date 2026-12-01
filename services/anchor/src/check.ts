/**
 * R4, for anyone: does the live log still agree with everything anchored on
 * chain? Uses only public endpoints and the pinned log key and contract.
 *   pnpm --filter kagami-anchor check
 */
import { checkAnchors, httpSource, TESTNET_ANCHOR, TESTNET_LOG_ID } from "kagami-pq";
import { LOG_URL, readAnchors } from "./chain.js";

console.log(`log      ${LOG_URL}\ncontract ${TESTNET_ANCHOR.contract} (QoreChain testnet EVM)`);
const anchors = await readAnchors(TESTNET_ANCHOR.contract, { logId: TESTNET_LOG_ID, operator: TESTNET_ANCHOR.operator });
const report = await checkAnchors(httpSource(LOG_URL), TESTNET_LOG_ID, anchors);
for (const line of report.checks) console.log(`  ok    ${line}`);
for (const line of report.failures) console.log(`  FAIL  ${line}`);
console.log(`${report.treeSize} entries, ${report.anchors} anchors, ${report.unanchored} entries newer than the last anchor`);
console.log(report.ok ? "R4 PASS" : "R4 FAIL");
process.exit(report.ok ? 0 : 1);
