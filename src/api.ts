import { Transaction, VersionedTransaction } from '@solana/web3.js';
import { Buffer } from 'buffer';

export type CoinInfo = {
  mint: string; name: string; symbol: string; image: string; description: string;
  priceSol: number; priceUsd: number; marketCap: number; liquidityUsd: number; volume24h: number; change24h: number | null;
  pair: string | null; dex: string | null; onCurve: boolean; graduated: boolean; progress: number | null;
  isPump: boolean; viaDoe: boolean; engine?: 'curve'; curve?: string; quote?: string; quoteSymbol?: string; holderRewards?: boolean; createdAt: number | null; solUsd: number;
};
export type FeedCoin = { mint: string; name: string; symbol: string; image: string; marketCapSol?: number; creator?: string; createdAt: number };
export type Config = { feeBps: number; feeWallet: string | null; pinata: boolean; solUsd: number; launches: number; engine?: 'curve' | 'pump' };
/** Where coins launch and trade: Doe's own curve once it is switched on, Pump.fun until then. */
export const venue = (cfg?: Config | null) => (cfg?.engine === 'curve' ? 'the Doe curve' : 'Pump.fun');
export const Venue = (cfg?: Config | null) => (cfg?.engine === 'curve' ? 'The Doe curve' : 'Pump.fun');

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

type AnyTx = Transaction | VersionedTransaction;
export type Signer = <T extends AnyTx>(tx: T) => Promise<T>;
/** Signs each transaction in turn and relays it. The server builds, the wallet signs. */
export async function signAndSend(b64s: string | string[], sign: Signer | Signer[], extra: Record<string, unknown> = {}) {
  const list = Array.isArray(b64s) ? b64s : [b64s];
  const signers = Array.isArray(sign) ? sign : [sign];
  let last = { signature: '', confirmed: false };
  for (const b of list) {
    const buf = Buffer.from(b, 'base64');
    let tx: AnyTx;
    try { tx = VersionedTransaction.deserialize(buf); } catch { tx = Transaction.from(buf); }
    for (const s of signers) tx = await s(tx);
    last = await api('/api/send', { tx: Buffer.from(tx.serialize()).toString('base64'), ...extra });
  }
  return last;
}

export const short = (s: string, n = 4) => `${s.slice(0, n)}…${s.slice(-n)}`;
export const solscan = (s: string, kind: 'tx' | 'account' | 'token' = 'account') => `https://solscan.io/${kind}/${s}`;
export const usd = (n?: number | null, digits = 2) => n === undefined || n === null || Number.isNaN(n) ? '—' : '$' + n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
export const sol = (n?: number | null, digits = 3) => n === undefined || n === null || Number.isNaN(n) ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: Math.min(digits, 2) });
export const compact = (n?: number | null) => {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n.toFixed(0);
};
export const price = (n?: number | null) => {
  if (!n) return '—';
  if (n >= 1) return '$' + n.toFixed(2);
  const z = Math.max(0, -Math.floor(Math.log10(n)) - 1);
  return '$' + n.toFixed(Math.min(12, z + 4));
};
export const qty = (n: number) => n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : n.toFixed(n < 10 ? 2 : 0);
export const ago = (t: number) => {
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
export const isAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());
