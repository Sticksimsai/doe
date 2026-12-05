// Disposable wallets ("Does"): throwaway keypairs made and kept in this browser.
// The main wallet only ever sends one a plain SOL transfer. The Doe signs the launches and trades and holds the coins.
// Keys never leave the browser, except in the backup file the person downloads.
import { Keypair, Transaction, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { api, signAndSend } from './api';

const KEY = 'doe.wallets.v1';
export type Doe = { address: string; secret: number[]; label: string; createdAt: number; backedUp: boolean };
export type Held = { mint: string; amount: number; name: string | null; symbol: string | null; image: string | null; valueUsd: number | null; valueSol: number | null; priceUsd?: number; change24h?: number | null; isPump?: boolean; viaDoe?: boolean; quoteSymbol?: string };
export type Balances = { address: string; sol: number; solUsd: number; tokens: Held[]; emptyAccounts: number };

const listeners = new Set<() => void>();
export const onChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function list(): Doe[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function write(all: Doe[]) { localStorage.setItem(KEY, JSON.stringify(all)); listeners.forEach((f) => f()); }
export const storageWorks = () => { try { localStorage.setItem(KEY + '.t', '1'); localStorage.removeItem(KEY + '.t'); return true; } catch { return false; } };
const nextLabel = (all: Doe[]) => `Doe ${String(all.length + 1).padStart(2, '0')}`;

export function create(): Doe {
  fetch('/api/stats/doe', { method: 'POST' }).catch(() => {}); // a count only: no address is sent
  const kp = Keypair.generate(), all = list();
  const d: Doe = { address: kp.publicKey.toBase58(), secret: Array.from(kp.secretKey), label: nextLabel(all), createdAt: Date.now(), backedUp: false };
  write([...all, d]);
  return d;
}
export function markBackedUp(address: string) { write(list().map((d) => (d.address === address ? { ...d, backedUp: true } : d))); }
export function remove(address: string) { write(list().filter((d) => d.address !== address)); }

/** Restore from a backup file or a pasted private key (base58 or a JSON byte array). */
export function restore(text: string): Doe {
  const t = text.trim();
  let kp: Keypair;
  try {
    const j = t.startsWith('{') || t.startsWith('[') ? JSON.parse(t) : null;
    const arr = Array.isArray(j) ? j : j?.secretKey;
    kp = Keypair.fromSecretKey(arr ? Uint8Array.from(arr) : bs58.decode(t));
  } catch { throw new Error('That is not a valid backup.'); }
  const all = list(), address = kp.publicKey.toBase58();
  const had = all.find((d) => d.address === address);
  if (had) return had;
  const d: Doe = { address, secret: Array.from(kp.secretKey), label: nextLabel(all), createdAt: Date.now(), backedUp: true };
  write([...all, d]);
  return d;
}

export const keypair = (d: Doe) => Keypair.fromSecretKey(Uint8Array.from(d.secret));
export const privateKey = (d: Doe) => bs58.encode(Uint8Array.from(d.secret));
/** The backup: a small JSON file that this site, Phantom or Solflare can import. */
export function downloadBackup(d: Doe) {
  const body = JSON.stringify({ app: 'doe', kind: 'disposable-wallet', address: d.address, privateKey: privateKey(d), secretKey: d.secret, createdAt: d.createdAt }, null, 2);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  a.download = `doe-wallet-${d.address.slice(0, 6)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/** Signs with a keypair held in the browser. Same shape as a wallet's signTransaction. */
export const keySigner = (kp: Keypair) => async <T extends Transaction | VersionedTransaction>(tx: T): Promise<T> => {
  if (tx instanceof VersionedTransaction) tx.sign([kp]); else tx.partialSign(kp);
  return tx;
};
export const signer = (d: Doe) => keySigner(keypair(d));
export const balances = (address: string) => api<Balances>(`/api/wallet/${address}`);

/** Send what a Doe holds back to a main wallet. */
export async function sweep(d: Doe, to: string, what: 'token' | 'tokens' | 'sol', mint?: string) {
  for (let i = 0; i < 8; i++) {
    const b = await api<{ txs: string[]; more?: boolean }>('/api/sweep/build', { disposable: d.address, to, what, mint });
    await signAndSend(b.txs, signer(d), { kind: 'sweep' });
    if (!b.more) break;
  }
}
/** Doe's small fee on a trade, paid by the disposable wallet with nothing for the person to approve. Never blocks the trade. */
export async function payFee(d: Doe, signature: string) {
  try {
    const f = await api<{ txs: string[] }>('/api/fee/build', { owner: d.address, signature });
    if (f.txs.length) await signAndSend(f.txs, signer(d), { kind: 'fee' });
  } catch { /* the trade already went through */ }
}

/** A trade from a Doe: one transaction for a SOL-paired coin, two for a token-paired one. Doe's fee is paid from the leg that moved SOL. */
export async function trade(d: Doe, body: Record<string, unknown>, solLeg: 'first' | 'last', onStep?: (s: string) => void) {
  type Built = { txs: string[]; next?: Record<string, unknown>; step?: string };
  const mint = String(body.mint);
  let b = await api<Built>('/api/trade/build', { owner: d.address, ...body }), sig = '';
  for (let i = 0; i < 3; i++) {
    if (b.step) onStep?.(b.step);
    if (b.txs.length) { const r = await signAndSend(b.txs, signer(d), { kind: 'trade', mint }); if (solLeg === 'last' || !sig) sig = r.signature; }
    if (!b.next) break;
    b = await api<Built>('/api/trade/build', { owner: d.address, ...body, ...b.next });
  }
  if (sig) await payFee(d, sig);
  return sig;
}
export type Position = { costSol: number; boughtSol: number; soldSol: number; realizedSol: number; paid: boolean; first: number };
export const positions = (address: string) => api<{ positions: Record<string, Position>; realizedSol: number; solUsd: number }>(`/api/positions/${address}`);
