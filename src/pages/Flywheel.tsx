import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, compact, short, solscan, sol, usd } from '../api';
import { Cipher, Enc, Num, Thumb } from '../ui';

type Round = { at: number; claimed: number; claimTx?: string; note?: string; holders?: number;
  buys: { mint: string; symbol: string; sol: number; tx?: string; error?: string }[];
  drops: { mint: string; symbol: string; tokens: number; recipients: number; sigs: string[]; error?: string }[] };
type Pick = { mint: string; symbol: string; name: string; image: string; volume24h: number; marketCap: number };
type Fly = { on: boolean; live: boolean; mint: string | null; wallet: string | null; share: number; everyMin: number; top: number; minHold: number; maxHolders: number; minAgeMin: number; minSol: number;
  waiting: number | null; budget: number; claimed: number; spent: number; picks: Pick[]; candidates: number; solUsd: number; nextAt: number | null;
  holders: { count: number; seen: number; top: { owner: string; share: number }[] } | null; rounds: Round[] };

const when = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const big = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n.toFixed(0);
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const STEPS = [['Collect', 'the creator fee'], ['Buy', 'the busiest coins'], ['Send', 'what was bought'], ['Hold', 'to receive']] as const;

/** One sealed figure: a label, a file number that never settles, the value, and a strip of cipher underneath. */
function Sealed({ label, value, sub, n }: { label: string; value: string; sub?: string; n: number }) {
  return (
    <div className="fwc">
      <i className="k1" /><i className="k2" />
      <div className="fwc-top"><span>{label}</span><em>N° {String(n).padStart(2, '0')} · <Enc n={4} group={0} /></em></div>
      <b><Num value={value} /></b>
      <small>{sub || ' '}</small>
      <div className="fwc-strip"><Enc n={44} dim group={4} /></div>
    </div>
  );
}

function Wheel({ f, step, now }: { f: Fly | null; step: number; now: number }) {
  const pct = Math.round((f?.share ?? 0.5) * 100);
  const state = !f ? '…' : !f.on ? 'Standby' : f.live ? 'Running' : 'Armed';
  return (
    <div className={`fw-wheel ${f?.on && f.live ? 'run' : ''}`}>
      <svg viewBox="0 0 400 400" aria-hidden="true">
        <circle className="r0" cx="200" cy="200" r="186" />
        <circle className="r1" cx="200" cy="200" r="158" />
        <circle className="r2" cx="200" cy="200" r="118" />
        <g className="spokes">{Array.from({ length: 48 }, (_, i) => <line key={i} x1="200" y1="20" x2="200" y2={i % 4 ? 28 : 36} transform={`rotate(${i * 7.5} 200 200)`} />)}</g>
        <g className="orbit"><circle cx="200" cy="42" r="6" /><circle className="tail" cx="200" cy="42" r="12" /></g>
      </svg>
      {STEPS.map(([a, b], i) => <div key={a} className={`fw-node n${i} ${step === i ? 'on' : ''}`}><em>0{i + 1}</em><b>{a}</b><span>{b}</span></div>)}
      <div className="fw-core">
        <span>{state}</span>
        <b>{pct}%</b>
        <small>of creator fees</small>
        {f?.nextAt ? <u>next round {clock(f.nextAt - now)}</u> : <u>{f?.on ? 'planning only' : 'not started'}</u>}
      </div>
    </div>
  );
}

export default function Flywheel() {
  const [f, setF] = useState<Fly | null>(null);
  const [step, setStep] = useState(0), [now, setNow] = useState(Date.now());
  useEffect(() => { const load = () => api<Fly>('/api/flywheel').then(setF).catch(() => {}); load(); const t = setInterval(load, 15_000); return () => clearInterval(t); }, []);
  useEffect(() => { const a = setInterval(() => setStep((s) => (s + 1) % 4), 2200), b = setInterval(() => setNow(Date.now()), 1000); return () => { clearInterval(a); clearInterval(b); }; }, []);
  const u = (n: number | null | undefined) => (n == null ? '—' : sol(n));
  const inUsd = (n: number | null | undefined) => (n && f?.solUsd ? usd(n * f.solUsd) : undefined);
  const maxVol = Math.max(1, ...(f?.picks || []).map((p) => p.volume24h));
  return (
    <div className="wrap page fw">
      <div className="page-head">
        <div><span className="label">Flywheel · file N° 0050</span><h1><Cipher text="The flywheel" once /></h1>
          <p>Fees from the main token buy the busiest coins launched here. What gets bought is sent to the main token's holders. Every round is on this page.</p></div>
        <span className="live" style={{ marginLeft: 0 }}><i />{!f ? 'Loading' : !f.on ? 'Standby' : f.live ? 'Running' : 'Armed · planning only'}</span>
      </div>

      <div className="fw-top">
        <Wheel f={f} step={step} now={now} />
        <div className="fw-grid">
          <Sealed n={1} label="Fees waiting" value={f ? `${u(f.waiting)}${f.waiting == null ? '' : ' SOL'}` : '…'} sub={inUsd(f?.waiting) || 'not collected yet'} />
          <Sealed n={2} label="Set aside for buys" value={f ? `${sol(f.budget)} SOL` : '…'} sub={inUsd(f?.budget) || `a round needs ${f ? sol(f.minSol) : '…'} SOL or more`} />
          <Sealed n={3} label="Spent on buys" value={f ? `${sol(f.spent)} SOL` : '…'} sub={inUsd(f?.spent) || 'since the start'} />
          <Sealed n={4} label="Rounds run" value={f ? String(f.rounds.length) : '…'} sub={f?.rounds[0] ? `last ${when(f.rounds[0].at)}` : 'none yet'} />
        </div>
      </div>

      <div className="fw-mid">
        <div className="card fw-panel">
          <div className="fw-ph"><b>Next on the list</b><span className="live"><i />Live</span></div>
          <p className="small muted">The top {f?.top ?? 3} coins launched here by the last day's volume, bought in equal parts. {f ? `${f.candidates} launched so far.` : ''}</p>
          {!f?.picks.length && <div className="fw-empty"><Enc n={24} dim /><span>No coin qualifies yet. It needs to be {f?.minAgeMin ?? 60} minutes old, paired with SOL and trading.</span></div>}
          {f?.picks.map((p, i) => (
            <Link to={`/coin/${p.mint}`} className="fw-pick" key={p.mint}>
              <em>0{i + 1}</em><Thumb src={p.image} name={p.symbol} />
              <div className="fw-pn"><b>${p.symbol}</b><span>{p.name}</span></div>
              <div className="fw-pv"><b>{compact(p.volume24h)}</b><span>24h volume</span></div>
              <div className="fw-bar"><i style={{ width: `${Math.max(4, (p.volume24h / maxVol) * 100)}%` }} /></div>
              <u>{Math.round(100 / f.picks.length)}%</u>
            </Link>
          ))}
        </div>
        <div className="card fw-panel">
          <div className="fw-ph"><b>Who receives</b><span className="small muted mono">{f?.holders ? `${f.holders.count} wallets` : 'sealed'}</span></div>
          <p className="small muted">Wallets holding {big(f?.minHold ?? 1e6)} or more of the main token, up to the largest {f?.maxHolders ?? 50}, in proportion to what they hold.</p>
          {f?.holders?.top.length ? f.holders.top.map((h, i) => (
            <div className="fw-hold" key={h.owner}><em>0{i + 1}</em><a href={solscan(h.owner)} target="_blank" rel="noreferrer" className="mono">{short(h.owner, 5)}</a>
              <div className="fw-bar"><i style={{ width: `${Math.max(3, h.share * 100)}%` }} /></div><u>{(h.share * 100).toFixed(1)}%</u></div>
          )) : Array.from({ length: 5 }, (_, i) => (
            <div className="fw-hold sealed" key={i}><em>0{i + 1}</em><span className="mono"><Enc n={10} dim group={5} /></span><div className="fw-bar"><i style={{ width: `${62 - i * 11}%` }} /></div><u>—</u></div>
          ))}
          {!f?.holders && <p className="small muted" style={{ marginTop: 12 }}>The list opens when the main token is live.</p>}
        </div>
      </div>

      <div className="fw-log">
        <div className="fw-lh"><i /><i /><i /><span>flywheel · every round, newest first</span><em>{f?.rounds.length || 0} on file</em></div>
        {!f?.rounds.length && <p className="fw-l0"><b>--:--</b> no rounds yet. the first one lands here with a link to every transaction.</p>}
        {f?.rounds.map((r) => (
          <div className="fw-round" key={r.at}>
            <p><b>{when(r.at)}</b> {r.claimed ? <>collected {sol(r.claimed)} SOL{r.claimTx && <> <a href={solscan(r.claimTx, 'tx')} target="_blank" rel="noreferrer">tx</a></>}</> : 'nothing to collect'}</p>
            {r.buys.map((b) => <p key={b.mint} className={b.error ? 'bad' : ''}><b>buy</b> <Link to={`/coin/${b.mint}`}>${b.symbol}</Link> with {sol(b.sol)} SOL {b.error ? `· did not go through: ${b.error}` : b.tx && <a href={solscan(b.tx, 'tx')} target="_blank" rel="noreferrer">tx</a>}</p>)}
            {r.drops.map((d) => <p key={d.mint} className={d.error ? 'bad' : ''}><b>send</b> {big(d.tokens)} ${d.symbol} to {d.recipients} holders {d.error ? `· partly sent: ${d.error}` : <>· {d.sigs.length} tx{d.sigs[0] && <> <a href={solscan(d.sigs[0], 'tx')} target="_blank" rel="noreferrer">first</a></>}</>}</p>)}
            {r.note && <p className="dim"><b>note</b> {r.note}</p>}
          </div>
        ))}
      </div>
      <p className="small muted" style={{ marginTop: 18, maxWidth: 760 }}>
        {f?.wallet && <>Flywheel wallet: <a href={solscan(f.wallet)} target="_blank" rel="noreferrer">{short(f.wallet, 6)}</a>. </>}
        This is not a promise of returns. The coins it buys are memecoins and most go to zero. Amounts depend on fees, which depend on trading, which can stop.
      </p>
    </div>
  );
}
