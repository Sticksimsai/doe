import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useWallet } from '@solana/wallet-adapter-react';
import { useWalletModal } from '@solana/wallet-adapter-react-ui';
import { api, ago, qty, short, sol, solscan, usd, signAndSend } from '../api';
import * as D from '../disposable';
import type { Doe, Balances, Held } from '../disposable';
import { Cipher, Copy, DoeId, DoeSetup, Out, Thumb, useDoes, useToast } from '../ui';

const amt = (n: number) => (n > 0 && n < 0.01 ? n.toPrecision(2) : n < 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 3 : 1 }) : qty(n));
const signed = (n: number, f: (v: number) => string) => `${n >= 0 ? '+' : '−'}${f(Math.abs(n))}`;
const slip = () => { try { const v = Number(localStorage.getItem('doe.slippage')); return [10, 25, 50].includes(v) ? v : 25; } catch { return 25; } };

function DoePanel({ d, main, needMain, index }: { d: Doe; main: string | null; needMain: () => void; index: number }) {
  const { signTransaction } = useWallet();
  const toast = useToast();
  const nav = useNavigate();
  const [bal, setBal] = useState<Balances | null>(null);
  const [pos, setPos] = useState<Awaited<ReturnType<typeof D.positions>> | null>(null);
  const [busy, setBusy] = useState('');
  const [step, setStep] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sure, setSure] = useState(false);
  const [backup, setBackup] = useState(false);
  const [load$, setLoad$] = useState('');
  const [ask, setAsk] = useState<{ mint: string; pct: number } | null>(null);
  const [showDust, setShowDust] = useState(false);
  const load = useCallback(() => D.balances(d.address).then(setBal).catch(() => {}), [d.address]);
  const loadPos = useCallback(() => D.positions(d.address).then(setPos).catch(() => {}), [d.address]);
  useEffect(() => { load(); const t = setInterval(load, 10_000); return () => clearInterval(t); }, [load]);
  useEffect(() => { loadPos(); const t = setInterval(loadPos, 45_000); return () => clearInterval(t); }, [loadPos]);

  async function run(label: string, fn: () => Promise<void>, done: string, needsMain = true) {
    if (needsMain && !main) return needMain();
    setBusy(label); setMsg(null); setStep('');
    try { await fn(); setMsg({ ok: true, text: done }); toast({ kind: 'ok', title: d.label, body: done }); } catch (e: any) { setMsg({ ok: false, text: e.message }); toast({ kind: 'bad', title: d.label, body: e.message }); } finally { setBusy(''); setStep(''); setAsk(null); load(); loadPos(); }
  }
  const everything = () => run('all', async () => {
    const b = await D.balances(d.address);
    if (b.tokens.length || b.emptyAccounts > 0) await D.sweep(d, main!, 'tokens');
    await D.sweep(d, main!, 'sol');
  }, 'Everything was sent to your main wallet.');
  const addSol = () => run('load', async () => {
    const n = Number(load$); if (!(n > 0)) throw new Error('Enter an amount of SOL.');
    if (!signTransaction) throw new Error('Connect your main wallet first.');
    const f = await api<{ txs: string[] }>('/api/fund/build', { owner: main, disposable: d.address, sol: n });
    await signAndSend(f.txs, signTransaction, { kind: 'fund' }); setLoad$('');
  }, 'SOL loaded.');
  const sell = (t: Held, pct: number) => run(`sell:${t.mint}`, async () => {
    await D.trade(d, { mint: t.mint, side: 'sell', percent: pct, slippage: slip() }, 'last', (x) => setStep(x));
  }, `Sold ${pct}% of ${t.symbol ? '$' + t.symbol : 'the coin'}. The SOL is in ${d.label}.`, false);

  const solUsd = bal?.solUsd || pos?.solUsd || 0;
  const rows = (bal?.tokens || []).map((t) => {
    const p = pos?.positions[t.mint], value = t.valueUsd ?? 0, valueSol = t.valueSol ?? 0;
    const paid = !!p?.paid && p.costSol > 0.000001, pnlSol = paid ? valueSol - p!.costSol : null;
    return { t, value, valueSol, paid, cost: paid ? p!.costSol : 0, pnlSol, pnlPct: paid && pnlSol !== null ? (pnlSol / p!.costSol) * 100 : null };
  }).sort((a, b) => b.value - a.value);
  const open = rows.filter((r) => r.value >= 0.05 && (r.paid || r.value >= 1));
  const dust = rows.filter((r) => !open.includes(r));
  const openPnl = open.reduce((n, r) => n + (r.pnlSol ?? 0), 0), openCost = open.reduce((n, r) => n + r.cost, 0);
  const worth = bal ? bal.sol * bal.solUsd + bal.tokens.reduce((n, t) => n + (t.valueUsd || 0), 0) : null;
  const empty = !!bal && !bal.tokens.length && bal.sol < 0.0005;
  const tone = (n: number | null) => (n === null || Math.abs(n) < 1e-9 ? '' : n > 0 ? 'up' : 'down');

  const row = (r: (typeof rows)[number], small = false) => {
    const { t } = r, selling = busy === `sell:${t.mint}`, asking = ask?.mint === t.mint;
    const go = () => t.isPump && nav(`/coin/${t.mint}`);
    return (
      <li key={t.mint} className={`${small ? 'dust' : ''} ${t.isPump ? 'go' : ''}`}>
        <div className="p-main" onClick={go} title={t.isPump ? 'Open the coin' : undefined}>
          <Thumb src={t.image} name={t.symbol || t.name} />
          <div className="p-name"><b>{t.symbol ? `$${t.symbol.slice(0, 14)}` : short(t.mint)}</b><small>{(t.name || '').slice(0, 40)}{!t.isPump && <em>Pairing token</em>}</small></div>
          <div className="p-cell"><span>Holding</span><b>{amt(t.amount)}</b></div>
          <div className="p-cell"><span>Value</span><b>{t.valueUsd === null ? '—' : usd(r.value)}</b><small>{t.valueSol ? `${sol(r.valueSol, 4)} SOL` : ''}</small></div>
          <div className="p-cell"><span>Paid</span><b>{r.paid ? `${sol(r.cost, 4)} SOL` : '—'}</b><small>{r.paid ? usd(r.cost * solUsd) : pos ? 'sent in' : ''}</small></div>
          <div className={`p-cell pnl ${tone(r.pnlSol)}`}><span>P&amp;L</span><b>{r.pnlSol === null ? '—' : signed(r.pnlSol * solUsd, (v) => usd(v))}</b><small>{r.pnlPct === null ? '' : `${signed(r.pnlPct, (v) => v.toFixed(1))}%`}</small></div>
        </div>
        <div className="p-act">
          {asking ? (
            <>
              <span className="p-ask">Sell {ask!.pct}% for about <b>{usd(r.value * ask!.pct / 100)}</b>?</span>
              <button className="btn sm sellgo" disabled={!!busy} onClick={() => sell(t, ask!.pct)}>{selling ? (step || 'Selling…') : 'Confirm'}</button>
              {!selling && <button className="link" onClick={() => setAsk(null)}>Cancel</button>}
            </>
          ) : (
            <>
              {[25, 50, 100].map((pct) => <button key={pct} className="btn sm" disabled={!!busy || t.valueUsd === null} onClick={() => setAsk({ mint: t.mint, pct })}>{pct === 100 ? 'Sell all' : `${pct}%`}</button>)}
              <button className="link" disabled={!!busy} onClick={() => run(t.mint, () => D.sweep(d, main!, 'token', t.mint), 'Sent to your main wallet.')}>{busy === t.mint ? 'Sending…' : 'Send to main'}</button>
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="card dp">
      <div className="dp-head">
        <div className="dp-card"><DoeId label={d.label} address={d.address} sol={bal?.sol ?? null} createdAt={d.createdAt} n={index + 1} /></div>
        <div className="dp-sum">
          <div className="dp-title"><b>{d.label}</b><Copy text={d.address}>{short(d.address, 6)}</Copy><span className={d.backedUp ? 'tag ok' : 'tag warn'}>{d.backedUp ? 'Backed up' : 'Not backed up'}</span><span className="live"><i />Live</span></div>
          <div className="dp-stats">
            <div><span>Total value</span><b>{worth === null ? '…' : usd(worth, worth >= 1000 ? 0 : 2)}</b></div>
            <div><span>SOL to trade</span><b>{bal ? sol(bal.sol) : '…'}</b><small>{bal ? usd(bal.sol * bal.solUsd) : ''}</small></div>
            <div className={tone(open.length && openCost ? openPnl : null)}><span>Open P&amp;L</span><b>{!pos ? '…' : openCost ? signed(openPnl * solUsd, (v) => usd(v)) : '—'}</b><small>{pos && openCost ? `${signed((openPnl / openCost) * 100, (v) => v.toFixed(1))}%` : ''}</small></div>
            <div className={tone(pos && Math.abs(pos.realizedSol) > 0.00005 ? pos.realizedSol : null)}><span>Realised</span><b>{!pos ? '…' : Math.abs(pos.realizedSol) > 0.00005 ? signed(pos.realizedSol * solUsd, (v) => usd(v)) : '—'}</b><small>{pos && Math.abs(pos.realizedSol) > 0.00005 ? `${signed(pos.realizedSol, (v) => sol(v, 4))} SOL` : ''}</small></div>
          </div>
          <div className="dp-actions">
            <div className="row" style={{ gap: 6 }}>
              <input style={{ width: 96, height: 36 }} inputMode="decimal" placeholder="SOL" value={load$} onChange={(e) => setLoad$(e.target.value.replace(/[^0-9.]/g, ''))} />
              <button className="btn sm primary" disabled={!!busy || !load$} onClick={addSol}>{busy === 'load' ? 'Approve…' : 'Load'}</button>
            </div>
            <button className="btn sm" disabled={!!busy || !bal || bal.sol < 0.0001} onClick={() => run('sol', () => D.sweep(d, main!, 'sol'), 'SOL sent to your main wallet.')}>{busy === 'sol' ? 'Sending…' : 'Withdraw SOL'}</button>
            <button className="btn sm" disabled={!!busy || !bal || empty} onClick={everything}>{busy === 'all' ? 'Sending…' : 'Withdraw everything'}</button>
          </div>
        </div>
      </div>

      <div className="dp-sec"><h3>Positions <em>{open.length}</em></h3><span className="small muted">Prices update every 10 seconds. Selling pays out in SOL, into this Doe.</span></div>
      {!bal ? <p className="dp-none">Loading</p> : open.length ? <ul className="plist">{open.map((r) => row(r))}</ul> : (
        <div className="dp-none">Nothing held yet. <Link to="/" className="link">Find a coin to trade</Link></div>
      )}
      {!!dust.length && (
        <>
          <button className="link dp-dust" onClick={() => setShowDust(!showDust)}>{showDust ? 'Hide' : 'Show'} {dust.length} small or unpriced {dust.length === 1 ? 'token' : 'tokens'} (dust and airdrops)</button>
          {showDust && <ul className="plist">{dust.map((r) => row(r, true))}</ul>}
        </>
      )}
      {msg && <p className={msg.ok ? 'msg ok' : 'msg'}>{msg.text}</p>}
      <div className="dw-foot">
        <span className="small muted">Made {ago(d.createdAt)}</span>
        <button className="link" onClick={() => setBackup(true)}>Back up</button>
        <a className="link out" href={solscan(d.address)} target="_blank" rel="noreferrer">Solscan <Out /></a>
        <button className="link rm" onClick={() => (sure ? D.remove(d.address) : setSure(true))} onBlur={() => setSure(false)}>{sure ? (empty ? 'Click again to bin it' : 'Not empty. Click again to bin it anyway') : 'Bin this Doe'}</button>
      </div>
      {backup && <DoeSetup existing={d} close={() => setBackup(false)} />}
    </div>
  );
}

export default function Wallets() {
  const all = useDoes();
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const [setup, setSetup] = useState(false);
  const [paste, setPaste] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const main = publicKey?.toBase58() || null;
  const restore = (text: string) => { try { const d = D.restore(text); setMsg(`Restored ${d.label} (${short(d.address, 6)}).`); setPaste(null); } catch (e: any) { setMsg(e.message); } };

  return (
    <div className="wrap page">
      <div className="page-head">
        <div><span className="label">Disposable wallets</span><h1><Cipher text="My Does" once /></h1><p>{main ? <>Withdrawals go to your connected wallet, <span className="mono">{short(main)}</span>.</> : 'Connect your main wallet to load a Doe or withdraw from one.'}</p></div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 16 }}>
          <button className="link" onClick={() => file.current?.click()}>Restore from backup</button>
          <button className="link" onClick={() => setPaste(paste === null ? '' : null)}>Paste a private key</button>
          <input ref={file} type="file" accept="application/json,.json,.txt" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) restore(await f.text()); e.target.value = ''; }} />
          <button className="btn primary" onClick={() => setSetup(true)}>New Doe</button>
        </div>
      </div>
      {paste !== null && (
        <div className="row" style={{ marginBottom: 14 }}>
          <input type="password" placeholder="Private key" value={paste} onChange={(e) => setPaste(e.target.value)} />
          <button className="btn" disabled={!paste} onClick={() => restore(paste)}>Restore</button>
        </div>
      )}
      {msg && <p className="msg ok" style={{ margin: '0 0 14px' }}>{msg}</p>}

      {all.length ? (
        <div className="dp-list">{all.map((d, index) => <DoePanel key={d.address} d={d} index={index} main={main} needMain={() => setVisible(true)} />)}</div>
      ) : (
        <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
          <div><h3>No Does in this browser</h3><p className="muted" style={{ marginTop: 8 }}>A Doe is a throwaway wallet that launches and trades for you. Make one here, or when you first buy or launch.</p></div>
          <button className="btn primary" onClick={() => setSetup(true)}>Create a Doe</button>
        </div>
      )}

      <section className="sec">
        <div className="sec-head"><div><h2>Good to know</h2></div></div>
        <div className="three">
          <div className="card soft fact"><b>Back it up</b><p>A Doe lives in this browser. Clear your browser data or change device without the backup, and whatever it holds is gone. The backup file also imports into Phantom or Solflare.</p></div>
          <div className="card soft fact"><b>Keep it small</b><p>Load what you plan to trade, not your savings. If this device is ever compromised, what is in the Doe is what is at risk.</p></div>
          <div className="card soft fact"><b>It is not hidden</b><p>Loading a Doe is a public SOL transfer from your main wallet. Doe keeps your wallet away from coins. It does not hide who you are.</p></div>
        </div>
      </section>
      {setup && <DoeSetup close={() => setSetup(false)} />}
    </div>
  );
}
