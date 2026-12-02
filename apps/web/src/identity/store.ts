/** What the page remembers about the identity between visits. Testnet only: the phrase is stored in the clear. */
const KEY = "kagami-identity-v1";

export interface Stored {
  mnemonic: string;
  address: string;
  /** Set once setup finished. */
  ready: boolean;
  fundingHash?: string;
  sealed?: { text: string; envelope: string };
  opened?: string;
  takeover?: { hash: string; seconds: string | null; message: string | null; refusal: string | null };
}

export const load = (): Stored | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
};
export const save = (value: Stored) => localStorage.setItem(KEY, JSON.stringify(value));
export const forget = () => localStorage.removeItem(KEY);
