/**
 * Everything a test identity does on chain, with no browser or Node specifics: the page and the headless
 * check (services/relay/scripts/identity-run.ts) run these same calls.
 */
import { classicalKeyFromPrivate } from "@qorechain/qoresign";
import { deriveSealKeys, sealKeysFromSeed, sealSeedFromMnemonic, signRecipientCard, type RecipientCard, type SealKeyPair } from "@qorechain/qoreseal";
import { createClient, deriveNativeAccount, derivePqcCanonical, directSignerFromPrivateKey, ensurePqcRegistered, generateMnemonic, msg } from "@qorechain/sdk";
import { sha256 } from "@noble/hashes/sha2.js";

export const CHAIN_ID = "qorechain-diana";
export const REST = "https://api-testnet.qore.host";

export interface Account {
  mnemonic: string;
  address: string;
  /** The key sealed notes go to. */
  keys: SealKeyPair;
  /** The key a thief would put on this account instead. */
  thiefKeys: SealKeyPair;
  native: Awaited<ReturnType<typeof deriveNativeAccount>>;
  pqc: ReturnType<typeof derivePqcCanonical>;
}

export const newMnemonic = (): string => generateMnemonic();

export async function accountFrom(mnemonic: string): Promise<Account> {
  const native = await deriveNativeAccount(mnemonic);
  const seed = sealSeedFromMnemonic({ mnemonic });
  const thiefSeed = sha256(new Uint8Array([...seed, ...new TextEncoder().encode("kagami-pq thief key")]));
  return {
    mnemonic,
    address: native.address,
    keys: deriveSealKeys({ mnemonic }),
    thiefKeys: sealKeysFromSeed(thiefSeed),
    native,
    pqc: derivePqcCanonical(native.address, mnemonic),
  };
}

const getJson = async (url: string): Promise<any> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
};

export async function balanceUqor(address: string): Promise<bigint> {
  const { balances } = await getJson(`${REST}/cosmos/bank/v1beta1/balances/${address}`);
  return BigInt(balances.find((b: { denom: string }) => b.denom === "uqor")?.amount ?? "0");
}

/** Wait until the chain says the transaction is in a block; fails if the chain says it failed. */
export async function waitForTx(hash: string): Promise<{ hash: string; height: number }> {
  for (let i = 0; ; i++) {
    try {
      const { tx_response: r } = await getJson(`${REST}/cosmos/tx/v1beta1/txs/${hash}`);
      if (r.code !== 0) throw Object.assign(new Error(`transaction ${hash} failed: ${r.raw_log}`), { final: true });
      return { hash, height: Number(r.height) };
    } catch (err) {
      if ((err as { final?: boolean }).final || i >= 30) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

async function connect(account: Account) {
  const signer = await directSignerFromPrivateKey(account.native.privateKey, "qor");
  return createClient({ network: "testnet" }).connectTx(signer, { pqcKeypair: account.pqc });
}

/** Register the account's ML-DSA key with proof of possession (once; later calls send nothing). */
export async function registerPqcKey(account: Account): Promise<{ hash?: string; height?: number }> {
  const tx = await connect(account);
  try {
    const done = await ensurePqcRegistered(tx, { pqcKeypair: account.pqc, rest: REST });
    if (!done.txHash) return {};
    return done.result?.height ? { hash: done.txHash, height: done.result.height } : waitForTx(done.txHash);
  } finally {
    tx.disconnect();
  }
}

/** Register an ML-KEM key on the account, signed by the account itself. Returns once it is in a block. */
export async function registerKemKey(account: Account, publicKey: Uint8Array): Promise<{ hash: string; height: number }> {
  const tx = await connect(account);
  try {
    // The default mode waits for the block over the node's RPC, which keeps the browser console free of "not found yet" noise.
    const sent = await tx.signAndBroadcast([msg.pqc.registerKemKey({ sender: account.address, publicKey })], "auto");
    if (sent.code !== 0) throw new Error(`transaction ${sent.transactionHash} failed: ${sent.rawLog ?? sent.code}`);
    return sent.height ? { hash: sent.transactionHash, height: sent.height } : await waitForTx(sent.transactionHash);
  } finally {
    tx.disconnect();
  }
}

/** The key the chain holds for this address now, as a hex-free comparison helper. */
export async function chainKey(address: string): Promise<Uint8Array | null> {
  const body = await getJson(`${REST}/qorechain/pqc/v1/kem/${address}`);
  if (!body.found) return null;
  return Uint8Array.from(atob(body.key.public_key), (c) => c.charCodeAt(0));
}

export function cardFor(account: Account, keys: SealKeyPair): RecipientCard {
  return signRecipientCard({
    chainId: CHAIN_ID,
    address: account.address,
    keys,
    classicalKey: classicalKeyFromPrivate(new Uint8Array(account.native.privateKey as Uint8Array), "secp256k1"),
    pqKey: { secretKey: account.pqc.secretKey },
  });
}

/** Publish the signed card to the log. The log reads the chain to check it, which may lag the block a little: retry briefly. */
export async function publishCard(logBase: string, card: RecipientCard): Promise<void> {
  let last = "";
  for (let i = 0; i < 8; i++) {
    const res = await fetch(`${logBase}/v1/cards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(card), signal: AbortSignal.timeout(20_000) });
    if (res.ok) return;
    last = `${res.status} ${await res.text()}`;
    if (res.status === 429) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`the log did not take the card: ${last}`);
}
