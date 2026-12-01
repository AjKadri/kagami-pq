/** The only code that holds account phrases. It runs on the server, never in the browser. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { classicalKeyFromPrivate } from "@qorechain/qoresign";
import { signRecipientCard, type SealKeyPair } from "@qorechain/qoreseal";
import { createClient, deriveNativeAccount, derivePqcCanonical, directSignerFromPrivateKey, ensurePqcRegistered, msg } from "@qorechain/sdk";
import { keyFingerprint } from "kagami-pq";
import { DEMO_PERSONAS, type PersonaId } from "kagami-pq/demo";

export const CHAIN_ID = "qorechain-diana";
export const REST = process.env.QORE_REST_URL ?? "https://api-testnet.qore.host";
const LOG = process.env.LOG_URL ?? "http://127.0.0.1:8787";
const ACCOUNTS = process.env.ACCOUNTS_PATH ?? fileURLToPath(new URL("../../../.secrets/accounts.json", import.meta.url));

export interface DemoChain {
  currentKey(who: PersonaId): Promise<{ publicKey: Uint8Array; sha3: string } | null>;
  /** `onSent` gets the hash as soon as the node accepts the transaction, before it is in a block. */
  register(who: PersonaId, publicKey: Uint8Array, onSent?: (hash: string) => void): Promise<{ hash: string; height: number }>;
  submitCard(who: PersonaId, keys: SealKeyPair): Promise<void>;
  balanceUqor(who: PersonaId): Promise<bigint>;
}

async function account(who: PersonaId) {
  const mnemonic = JSON.parse(readFileSync(ACCOUNTS, "utf8"))[who] as string | undefined;
  if (!mnemonic) throw new Error(`no account for ${who} in ${ACCOUNTS}`);
  const native = await deriveNativeAccount(mnemonic);
  if (native.address !== DEMO_PERSONAS[who].address) throw new Error(`the account for ${who} is not ${DEMO_PERSONAS[who].address}`);
  return { native, pqc: derivePqcCanonical(native.address, mnemonic) };
}

const getJson = async (url: string): Promise<any> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
};

export const testnet: DemoChain = {
  async currentKey(who) {
    const body = await getJson(`${REST}/qorechain/pqc/v1/kem/${DEMO_PERSONAS[who].address}`);
    if (!body.found) return null;
    const publicKey = new Uint8Array(Buffer.from(body.key.public_key, "base64"));
    return { publicKey, sha3: keyFingerprint(publicKey) };
  },

  async register(who, publicKey, onSent) {
    const { native, pqc } = await account(who);
    const client = createClient({ network: "testnet" });
    const signer = await directSignerFromPrivateKey(native.privateKey, "qor");
    const tx = await client.connectTx(signer, { pqcKeypair: pqc });
    await ensurePqcRegistered(tx, { pqcKeypair: pqc, rest: REST });
    // "sync" returns once the node has accepted the transaction; the loop below waits for the block.
    const sent = await tx.signAndBroadcast([msg.pqc.registerKemKey({ sender: native.address, publicKey })], "auto", undefined, { mode: "sync" });
    onSent?.(sent.transactionHash);
    // Success is what the chain says about the included tx, not that broadcast replied.
    for (let i = 0; ; i++) {
      try {
        const { tx_response: r } = await getJson(`${REST}/cosmos/tx/v1beta1/txs/${sent.transactionHash}`);
        if (r.code !== 0) throw Object.assign(new Error(`tx ${sent.transactionHash} failed: ${r.raw_log}`), { final: true });
        return { hash: sent.transactionHash, height: Number(r.height) };
      } catch (err) {
        if ((err as { final?: boolean }).final || i >= 20) throw err;
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  },

  async submitCard(who, keys) {
    const { native, pqc } = await account(who);
    const card = signRecipientCard({
      chainId: CHAIN_ID,
      address: native.address,
      keys,
      classicalKey: classicalKeyFromPrivate(new Uint8Array(native.privateKey as Uint8Array), "secp256k1"),
      pqKey: { secretKey: pqc.secretKey },
    });
    const res = await fetch(`${LOG}/v1/cards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(card) });
    if (!res.ok) throw new Error(`the log refused the card: ${res.status} ${await res.text()}`);
  },

  async balanceUqor(who) {
    const { balances } = await getJson(`${REST}/cosmos/bank/v1beta1/balances/${DEMO_PERSONAS[who].address}`);
    return BigInt(balances.find((b: { denom: string }) => b.denom === "uqor")?.amount ?? "0");
  },
};
