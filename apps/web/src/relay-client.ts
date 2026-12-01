/** Ask the demo relay for one scripted transaction, reporting its hash as soon as the node has it. */
export interface Sent { hash?: string; height?: number }

export async function sendDemo(action: string, onHash: (hash: string) => void = () => {}): Promise<Sent> {
  const id = crypto.randomUUID();
  let watching = true;
  const watch = setInterval(() => {
    void fetch(`/relay/v1/progress?id=${id}`)
      .then((r) => r.json())
      .then(({ sent }) => watching && sent?.length && onHash(sent.at(-1).hash))
      .catch(() => {});
  }, 500);
  try {
    const res = await fetch(`/relay/v1/demo/${action}?id=${id}`, { method: "POST" });
    const body = await res.json().catch(() => ({ error: `the relay answered HTTP ${res.status}` }));
    if (!body.ok) throw new Error(body.error);
    const tx = body.steps.filter((s: { tx?: unknown }) => s.tx).at(-1)?.tx as { hash: string; height: number } | undefined;
    return { hash: tx?.hash, height: tx?.height };
  } finally {
    watching = false;
    clearInterval(watch);
  }
}
