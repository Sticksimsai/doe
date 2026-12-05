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

/** Keeps one "…doe" address ready. `take` hands it over (waiting a while if the search is still going) and starts on the next. */
export function useVanityMint() {
  const cur = useRef<Search | null>(null), found = useRef<Keypair | null>(null);
  const [state, setState] = useState<{ ready: boolean; address: string | null; progress: number; failed: boolean }>({ ready: false, address: null, progress: 0, failed: false });
  const begin = () => {
    cur.current?.stop(); found.current = null; setState({ ready: false, address: null, progress: 0, failed: false });
    const s = search(SUFFIX); cur.current = s;
    s.promise.then((kp) => { if (cur.current !== s) return; found.current = kp; setState({ ready: true, address: kp.publicKey.toBase58(), progress: 1, failed: false }); })
      .catch(() => { if (cur.current === s) setState((x) => ({ ...x, failed: true })); });
  };
  useEffect(() => {
    begin();
    // the chance of having found one by now, given how many have been tried
    const t = setInterval(() => { const s = cur.current; if (s && !found.current) setState((x) => (x.ready ? x : { ...x, progress: 1 - Math.exp(-s.tried() / ODDS) })); }, 700);
    return () => { clearInterval(t); cur.current?.stop(); cur.current = null; };
  }, []);
  /** The address to launch with. Waits up to `waitMs` for the search; after that a plain random address is used. */
  const take = async (waitMs = 45_000): Promise<{ mint: Keypair; vanity: boolean }> => {
    const s = cur.current;
    let kp = found.current;
    if (!kp && s) kp = await Promise.race([s.promise.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), waitMs))]);
    return kp ? { mint: kp, vanity: true } : { mint: Keypair.generate(), vanity: false };
  };
  /** Call once the address has gone out in a launch: an address is used once, so the search starts on the next. */
  const spent = () => begin();
  return { ...state, take, spent };
}
