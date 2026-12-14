"use client";

const pendingReads = new Map<string, Promise<Response>>();

/** Comparte solo GET simultáneos. No guarda respuestas ni estados de pago entre lecturas. */
export async function deduplicatedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if ((init.method ?? "GET").toUpperCase() !== "GET" || init.signal) return fetch(url, init);
  const headers = Array.from(new Headers(init.headers).entries()).sort(([a], [b]) => a.localeCompare(b));
  const key = JSON.stringify([url, headers]);
  let pending = pendingReads.get(key);
  if (!pending) {
    pending = fetch(url, { ...init, cache: "no-store" });
    pendingReads.set(key, pending);
    const clear = () => { if (pendingReads.get(key) === pending) pendingReads.delete(key); };
    void pending.then(clear, clear);
  }
  return (await pending).clone();
}
