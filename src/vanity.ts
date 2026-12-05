// Coins launched here get an address that ends in "doe", the way Pump.fun's own end in "pump".
// The search starts when the launch page opens and runs on a few background threads in the browser.
import { useEffect, useRef, useState } from 'react';
import { Keypair } from '@solana/web3.js';

export const SUFFIX = 'doe';
const ODDS = 58 ** SUFFIX.length; // one address in this many ends the right way

type Search = { promise: Promise<Keypair>; stop: () => void; tried: () => number };
function search(suffix: string): Search {
  const n = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
  const counts = new Array(n).fill(0); let workers: Worker[] = [];
  const stop = () => { workers.forEach((w) => w.terminate()); workers = []; };
  const promise = new Promise<Keypair>((resolve, reject) => {
    try {
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./vanity.worker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<{ seed?: Uint8Array; tried: number }>) => {
          counts[i] = e.data.tried;
          if (!e.data.seed) return;
          const kp = Keypair.fromSeed(e.data.seed);
          if (kp.publicKey.toBase58().endsWith(suffix)) { stop(); resolve(kp); }
        };
        w.onerror = () => { stop(); reject(new Error('search failed')); };
        w.postMessage({ suffix }); workers.push(w);
      }
    } catch (e) { stop(); reject(e); }
  });
  promise.catch(() => {});
  return { promise, stop, tried: () => counts.reduce((a, b) => a + b, 0) };
}

/**
 * Keeps one "…doe" address ready for the launch. The site keeps a shelf of them ready, so normally there is nothing to
 * wait for: one is taken at the moment of launch. Only if the shelf is empty does this browser search for its own.
 */
export function useVanityMint() {
  const cur = useRef<Search | null>(null), found = useRef<Keypair | null>(null);
  const [state, setState] = useState<{ ready: boolean; address: string | null; progress: number; failed: boolean; shelf: boolean }>({ ready: false, address: null, progress: 0, failed: false, shelf: false });
  const local = () => {
    if (cur.current) return;
    const s = search(SUFFIX); cur.current = s;
    s.promise.then((kp) => { if (cur.current !== s || found.current) return; found.current = kp; setState((x) => ({ ...x, ready: true, address: kp.publicKey.toBase58(), progress: 1 })); })
      .catch(() => { if (cur.current === s) setState((x) => ({ ...x, failed: true })); });
  };
  const stopLocal = () => { cur.current?.stop(); cur.current = null; };
  const check = () => fetch('/api/vanity').then((r) => r.json()).then((r: { ready: number }) => {
    if (found.current) return;
    if (r.ready > 0) { stopLocal(); setState((x) => ({ ...x, ready: true, shelf: true, progress: 1, failed: false })); }
    else { setState((x) => ({ ...x, ready: false, shelf: false })); local(); }
  }).catch(() => local());
  useEffect(() => {
    check();
    // the chance of having found one by now, given how many have been tried
    const t = setInterval(() => { const s = cur.current; if (s && !found.current) setState((x) => (x.ready ? x : { ...x, progress: 1 - Math.exp(-s.tried() / ODDS) })); }, 700);
    return () => { clearInterval(t); stopLocal(); };
  }, []);
  /** The address to launch with: the one already held, else one off the shelf, else this browser's own search (waiting up to `waitMs`), else a plain random one. */
  const take = async (waitMs = 45_000): Promise<{ mint: Keypair; vanity: boolean }> => {
    if (found.current) return { mint: found.current, vanity: true };
    try {
      const r = await fetch('/api/vanity/take', { method: 'POST' });
      if (r.ok) {
        const j = await r.json() as { seed: string };
        const kp = Keypair.fromSeed(Uint8Array.from(atob(j.seed), (c) => c.charCodeAt(0)));
        if (kp.publicKey.toBase58().endsWith(SUFFIX)) { stopLocal(); found.current = kp; setState((x) => ({ ...x, ready: true, shelf: false, address: kp.publicKey.toBase58(), progress: 1 })); return { mint: kp, vanity: true }; }
      }
    } catch { /* fall through to this browser's own search */ }
    local();
    const s = cur.current;
    const kp = s ? await Promise.race([s.promise.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), waitMs))]) : null;
    return kp ? { mint: kp, vanity: true } : { mint: Keypair.generate(), vanity: false };
  };
  /** Call once the address has gone out in a launch: an address is used once, so the next launch gets a new one. */
  const spent = () => { stopLocal(); found.current = null; setState({ ready: false, address: null, progress: 0, failed: false, shelf: false }); check(); };
  return { ...state, take, spent };
}
