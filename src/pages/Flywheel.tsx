import { useEffect, useState } from 'react';
import { api, short, solscan, sol } from '../api';
import { Cipher } from '../ui';

type Round = { at: number; claimed: number; claimTx?: string; note?: string; holders?: number;
  buys: { mint: string; symbol: string; sol: number; tx?: string; error?: string }[];
  drops: { mint: string; symbol: string; tokens: number; recipients: number; sigs: string[]; error?: string }[] };
type Fly = { on: boolean; live: boolean; mint: string | null; wallet: string | null; share: number; everyMin: number; top: number; minHold: number; maxHolders: number; minAgeMin: number;
  waiting: number | null; budget: number; claimed: number; spent: number; rounds: Round[] };

const when = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const big = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n.toFixed(0);

export default function Flywheel() {
  const [f, setF] = useState<Fly | null>(null);
  useEffect(() => { const load = () => api<Fly>('/api/flywheel').then(setF).catch(() => {}); load(); const t = setInterval(load, 30_000); return () => clearInterval(t); }, []);
  const pct = Math.round((f?.share ?? 0.5) * 100);
  return (
    <div className="wrap page">
      <div className="page-head">
        <div><span className="label">The flywheel</span><h1><Cipher text="Fees buy the pad" once /></h1>
          <p>{pct}% of the main token's creator fee buys the busiest coins launched here. What it buys is sent to the main token's holders. Every step is listed below.</p></div>
      </div>
      <div className="card" style={{ padding: 22, marginBottom: 18 }}>
        <div className="stats">
          <div><span>Status</span><b>{!f ? '…' : !f.on ? 'Not started' : f.live ? 'Running' : 'Planning only'}</b></div>
          <div><span>Fees waiting</span><b>{f?.waiting == null ? '—' : `${sol(f.waiting)} SOL`}</b></div>
          <div><span>Set aside for buys</span><b>{f ? `${sol(f.budget)} SOL` : '…'}</b></div>
          <div><span>Spent on buys so far</span><b>{f ? `${sol(f.spent)} SOL` : '…'}</b></div>
        </div>
        {f && <p className="small muted" style={{ marginTop: 14 }}>
          Each round buys the top {f.top} coins launched here by the last day's volume, in equal parts. A coin has to be at least {f.minAgeMin} minutes old and paired with SOL.
          {' '}Wallets holding {big(f.minHold)} or more of the main token receive, up to the largest {f.maxHolders}, in proportion to what they hold. It runs about every {f.everyMin} minutes when there are enough fees.
          {f.wallet && <> Flywheel wallet: <a href={solscan(f.wallet)} target="_blank" rel="noreferrer">{short(f.wallet, 6)}</a>.</>}
        </p>}
      </div>
      <div className="row between" style={{ marginBottom: 10 }}><h2 className="h2">Rounds</h2><span className="small muted">{f?.rounds.length || 0} on record</span></div>
      {!f?.rounds.length && <div className="card" style={{ padding: 22 }}><p className="muted">No rounds yet. The first one will show here, with a link to every transaction.</p></div>}
      {f?.rounds.map((r) => (
        <div className="card" key={r.at} style={{ padding: 18, marginBottom: 12 }}>
          <div className="row between small" style={{ marginBottom: 10 }}><b className="mono">{when(r.at)}</b>
            <span className="muted">{r.claimed ? <>Collected {sol(r.claimed)} SOL{r.claimTx && <> · <a href={solscan(r.claimTx, 'tx')} target="_blank" rel="noreferrer">tx</a></>}</> : 'Nothing collected'}</span></div>
          {r.buys.map((b) => <div className="row between small" key={b.mint} style={{ padding: '6px 0', borderTop: '1px solid var(--line-2)' }}>
            <span>Bought <a href={`/coin/${b.mint}`}>${b.symbol}</a> with {sol(b.sol)} SOL</span>
            <span className="muted">{b.error ? `did not go through: ${b.error}` : b.tx ? <a href={solscan(b.tx, 'tx')} target="_blank" rel="noreferrer">tx</a> : ''}</span></div>)}
          {r.drops.map((d) => <div className="row between small" key={d.mint} style={{ padding: '6px 0', borderTop: '1px solid var(--line-2)' }}>
            <span>Sent {big(d.tokens)} ${d.symbol} to {d.recipients} holders</span>
            <span className="muted">{d.error ? `partly sent: ${d.error}` : `${d.sigs.length} transaction${d.sigs.length === 1 ? '' : 's'}`}{d.sigs[0] && <> · <a href={solscan(d.sigs[0], 'tx')} target="_blank" rel="noreferrer">first</a></>}</span></div>)}
          {r.note && <p className="small muted" style={{ marginTop: 8 }}>{r.note}</p>}
        </div>
      ))}
      <p className="small muted" style={{ marginTop: 18, maxWidth: 720 }}>This is not a promise of returns. The coins it buys are memecoins and most go to zero. Amounts depend on fees, which depend on trading, which can stop.</p>
    </div>
  );
}
