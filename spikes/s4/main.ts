/** S4: derive keys from a throwaway demo mnemonic, seal and open entirely in the browser. */
import { deriveSealKeys, open, recipientOf, seal } from "@qorechain/qoreseal";
import { generateMnemonic } from "@qorechain/sdk";

const out = document.getElementById("out")!;
try {
  const chainId = "qorechain-diana";
  const purpose = "kagami-vault";
  // Synthetic: generated fresh in this tab and never stored or sent anywhere.
  const bea = deriveSealKeys({ mnemonic: generateMnemonic() });
  const cole = deriveSealKeys({ mnemonic: generateMnemonic() });
  const outsider = deriveSealKeys({ mnemonic: generateMnemonic() });
  const secret = "DATABASE_URL=postgres://synthetic-demo";

  const t0 = performance.now();
  const envelope = seal({ chainId, purpose, recipients: [recipientOf(bea), recipientOf(cole)], plaintext: new TextEncoder().encode(secret) });
  const t1 = performance.now();
  const dec = (keys: typeof bea, env = envelope) => new TextDecoder().decode(open({ chainId, purpose, envelope: env, keys }));
  const rejects = (fn: () => unknown) => { try { fn(); return "NOT REJECTED"; } catch (e) { return (e as { code?: string }).code ?? "error"; } };
  const tampered = envelope.slice();
  tampered[tampered.length - 1]! ^= 1;

  out.textContent = JSON.stringify({
    beaOpens: dec(bea) === secret,
    coleOpens: dec(cole) === secret,
    outsider: rejects(() => dec(outsider)),
    tamperedEnvelope: rejects(() => dec(bea, tampered)),
    mlkemPublicKeyBytes: bea.mlkemPublicKey.length,
    envelopeBytes: envelope.length,
    sealMs: Math.round(t1 - t0),
    userAgent: navigator.userAgent,
  }, null, 2);
} catch (e) {
  out.textContent = "FAILED: " + (e as Error).stack;
}
